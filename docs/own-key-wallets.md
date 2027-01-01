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
that changes by itself once it is used, check an address on the BitBox02, send, and remove it from the account. The
address changes at once while the wallet's live updates run, and at the next load of the view without them (RCV-4).

Not part of this specification:

- choosing the coins of a payment, and notes or labels of transactions and addresses;
- cancelling and speeding up a payment of these wallets;
- a payment signed over more than one session, and a partly signed payment kept as a file or QR code;
- other scripts for the three configurations (Taproot, P2SH-wrapped segwit), other thresholds and key counts than
  2-of-3;
- multisig with a Ledger or a Trezor, and sending from a single-key account of a Ledger or a Trezor: their signing
  has no device emulator in the full-stack harness, so it has no real test (section 6.1);
- buying into and selling from these wallets through DFX;
- the two configurations of `/wallet/ultra` with the DFX co-signer, which stay as they are on the page. Their key sets
  need the proof of 4.4 as every key set does; how a Ledger, a Trezor or the DFX key gives it is open.

Terms: a **device account** is the single-key account of a BitBox02 (A). A **key set** is the three keys of a multisig
wallet (B, C), the **wallet key** the one of them that comes from the DFX Web Wallet's own seed (B), and the **wallet
sheet** the descriptor that holds the three public keys. A **registration** is a device account or a key set stored in
wallet-api; it is **bound** once its keys have proven it (4.4).

## 2. Current state

**App**

- `/wallet/hardware` (`src/components/home/wallet/passkey-hardware-page.tsx`, switch `hardwareWallets`) offers Ledger,
  Trezor and BitBox02, connects the chosen device through `src/hardware/device-transport.ts`, registers its BIP-84
  account key as an `xpub` wallet of wallet-api and lists the account's `xpub` wallets, also those added as a pasted
  key in the wallet list. It shows the receive address of index 0 and compares it with the address the device shows.
  It signs nothing. It does not run the wallet's live updates, and while wallet-api's feature `walletManagement` is
  off it shows a load error.
- `/wallet/ultra` (`src/components/home/wallet/passkey-ultra.tsx`, switch `ultra`) explains the 2-of-3 multisig with
  the DFX co-signer, offers its two configurations and a summary. It reads no key, sends no request and registers
  nothing.
- The DFX sign-in with a BitBox02 (`src/hooks/wallets/bitbox.hook.ts`) signs the sign-in message with the key of the
  account, address type and index the user chooses, by default account 0, native segwit and index 0, always with
  coin type 0.
- The maker's library keeps the pairing of the browser with each BitBox02 it has paired with in `localStorage` (key
  `bitbox02Config`: the browser's key of the encrypted channel and the public key of each device), so a paired device
  connects without the pairing code. `/wallet/hardware` with `@bitboxswiss/bitbox-api` and the BitBox02 sign-in of the
  main app with `bitbox-api` share that entry, nothing removes it, and the list of places in CONTRIBUTING.md,
  "The device never stores wallet data", item 4, does not name it.

**wallet-api** (the names in quotes are sections of its `README.md`)

- `xpub` wallets (feature `walletManagement`, "Wallets") are watch-only: wallet-api derives their addresses, keeps 20
  unused ones after the last used one on each chain and answers them with `chain` and `index`, without saying which
  are used. It names no receive address and lists no outgoing payments, any number of accounts may watch the same
  key, its addresses count toward the account's cap of 1000 requested addresses, and its delete does not look at
  payments.
- `POST prepare` with `bip32Derivation: true` (feature `hardwareWallets`, "Hardware wallets") builds a payment a device
  can sign, but only from addresses of a descriptor registered with `POST descriptor`. The coins of an `xpub` wallet
  answer 422 `DerivationUnknown`. The request names its `addresses` and its `changeAddress` itself, and a new prepare
  releases the account's earlier unsubmitted prepared payments of the same addresses.
- An address belongs to the account whose submitted payment with verified signatures spent from it. An address
  without an owner may be prepared from by every account that asked for it, which reserves its coins for ten minutes
  each time, and a descriptor registered with `POST descriptor` takes the addresses of its key that have no owner
  ("`POST prepare`").
- The routes `descriptor`, `account`, `prepare`, `combine` and `submit` below `/v1/wallet/ultra/:blockchain/` (feature
  `ultra`, `docs/ultra-multisig.md`) serve `wsh(sortedmulti(2,K1,K2,K3))` with three BIP-48 keys, up to five per account
  and blockchain. The account view answers 404 `DescriptorNotRegistered` for an account without a key set. It lists the
  addresses without their index and names no receive address. A prepare spends confirmed outputs only. A prepared
  payment takes the first unused change address without reserving it, lives ten minutes, and is freed before that only
  by `POST /v1/wallet/bitcoin/:blockchain/prepare/:prepareId/cancel`; the account view does not list it. A key set is
  bound to the first account that registers it, without a proof by a key, and no route removes a registration.
- The confirmation of a payment with the passkey or the password (feature `transactionPasskeyConfirmation`,
  "Transaction confirmation") is a challenge that lives five minutes; `submit` takes it only unused and unexpired.
- The event stream (feature `liveUpdates`, "Live events") sends `chain` to the account of a registered descriptor and to
  the accounts whose wallet holds an address when a transaction of that address is seen and at the end of an address
  sync.
- The sync service derives and watches 20 unused addresses after the last used one on each chain of a descriptor.
- A 2xx of `submit`, of the Bitcoin and of the Ultra routes, says that wallet-api took the payment, not that the network
  did: the sync service broadcasts it, and a refusal can come later. The payment's row in `outgoing` of the account answer
  names it (`rejected`, `failed`), so a page that shows a payment as sent follows that row
  (`src/components/home/wallet/passkey-payment-status.ts`). No field of a refused row proves that the payment never
  reached the network: `broadcastAt` is set only by an answer the sync service received, and `attempts` does not count
  an attempt whose outcome it could not store. A refused payment can still be confirmed, and no page offers a new
  payment for it (`sentNotFinal` of `src/components/home/wallet/passkey-submit.ts`). The same holds for
  `BroadcastRejected` and `BroadcastFailed` of `submit`, which repeat the state of that row.
- wallet-api's `docs/response-time-rule.md`, read at `875a3a6`, when the bound of every call was still 100 ms, listed two
  routes these flows use as known violations:
  - `POST account` of the Bitcoin routes writes on every request, so its COMMIT waits for the disk (137.1 ms once in 70
    runs, DFXswiss/wallet-api#250). With the feature `bitcoinSpeedUp` on, single requests took 110.5 to 163.4 ms, and
    their cause is not established (DFXswiss/wallet-api#251). Its count of the waiting address requests grows with the
    requests of the last 24 hours (92.3 to 105.2 ms at 50,000 of them). All of it is within the default maximum of
    500 ms.
  - `submit` of the Ultra routes with 200 inputs, the most a payment has, took 627.3 to 1,316.4 ms in 15 of 15 runs (8.2
    to 19.1 ms with one input), over the default maximum of 500 ms too. The PSBT library validates the public keys of
    every input each time it decodes, updates or encodes the PSBT. The wait for the broadcast is not the cause: `submit`
    has none.

**DFX packages**

- `@dfx.swiss/core` has the five Ultra calls and the wallet list calls.
- `BitBox02Signer` of `@dfx.swiss/wallet/hardware` connects through `@bitboxswiss/bitbox-api`, reads the
  BIP-84 account key, and shows and signs P2WPKH only. `BitcoinSend` signs through a signer for a public-only account;
  it prepares from a wallet of the wallet list by its id and checks the prepared payment against the account. The signer
  closes the device also while a request waits there, and refuses a firmware below 9.29.0.
- `@dfx.swiss/wallet` in the pinned 2.0.0-beta.59 derives a BIP-48 key of the open wallet
  (`KeyRing.bitcoinMultisigAccount()`, `m/48'/0'/0'/2'`, on the test networks `m/48'/1'/0'/2'`) and signs the multisig
  inputs of a PSBT with it (`signMultisigPsbt()`). The app does not use either yet. `@dfx.swiss/bip322-multisig` reads
  `wsh(sortedmulti(…))` descriptors of mainnet keys for its own purpose, the signed message of a multisig address.

**Tests**

- `e2e-stack/specs/hardware-wallet.spec.ts` drives `/wallet/hardware` with a Trezor through a stand-in of Trezor
  Suite and with a BitBox02 through a firmware simulator of the maker; its cases of a registered device account and of a
  payment from it are `test.fixme`. `docs/test-architecture.md`, "The BitBox02 full-stack cases run the maker's firmware
  simulators", describes the simulators, their seeds, the relay and the `navigator.hid` of the harness.
  `e2e-stack/specs/bitbox02-simulator.spec.ts` holds the cases of the proofs of section 8.2. The harness has no Ledger.
- The live check of a deployed environment (`docs/test-environments.md`, "The DFX Web Wallet on dev") opens each of the
  two pages whose app switch is on, with the run's one wallet: `e2e-stack/specs/shared/wallet-security.spec.ts` has the
  tiles "Hardware wallets page offers the devices" and "DFX Ultra explains its setups". Connecting a hardware wallet and
  activating DFX Ultra are gaps of its inventory.

## 3. Concept

### 3.1 Principles

1. **A key never leaves its holder.** A BitBox02 keeps its keys. The wallet key of configuration B is derived from the
   seed in the memory of the open tab and is gone when the wallet locks. wallet-api holds public keys and never signs.
2. **No key of DFX.** Any two own keys spend. A payment needs no signature, account state or identification of DFX.
3. **A standard wallet.** The wallet is the output descriptor of section 4.3 and nothing else. Every coordinator that
   reads it spends with the same keys without DFX, and a wallet of that form made elsewhere (for example in Sparrow)
   is taken over with its addresses and its coins; nothing is moved. wallet-api finds the coins within its gap of 20
   unused addresses on each chain.
4. **wallet-api computes, the client checks.** Addresses, the receive index, balances, history, the coins of a
   payment, the unsigned payment, the signature checks and the submission belong to wallet-api (CONTRIBUTING.md, "Where
   the logic lives"). The app shows them and sends the user's intent. `@dfx.swiss/wallet` checks every answer that
   leads to an address on the screen or to a signature against the public keys and the user's entry.
5. **The display of the BitBox02 is the anchor.** Every BitBox02 of a wallet registers the multisig account and shows
   its three keys, which the user compares across the devices. It shows an address on request, and before it signs it
   shows the recipient, the amount and the fee. The change of the registered account gets no screen of its own (proof 4
   of 8.2); the package checks it before a key signs (PKG-4, PKG-8). In B the third key has no device of its own; MS-3
   names the check for it.
6. **No wallet datum is stored on the device that runs the browser** (CONTRIBUTING.md, "The device never stores wallet
   data"). The key set is in wallet-api; a signature that is not submitted yet is in the memory of the tab only. The one
   place these flows keep is the pairing entry of `bitbox-api` that exists today (PLT-4).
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

| Case                                                    | A                                                   | B                                                                                                                                                                                        | C                                                                                                  |
| ------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| wallet-api answers an address that is not the wallet's  | refused by RCV-3                                    | the same                                                                                                                                                                                 | the same                                                                                           |
| wallet-api answers a payment the user did not enter     | refused by PKG-8; the device shows it               | refused by PKG-4; the device shows it                                                                                                                                                    | the same as B                                                                                      |
| wallet-api answers a message that is no proof challenge | refused by PKG-3; the device shows the message      | refused by PKG-2 and PKG-3                                                                                                                                                               | refused by PKG-3                                                                                   |
| One key is lost                                         | the device backup restores it, else no access       | the other two spend as long as the wallet account can still be opened or the wallet sheet was kept; the wallet key returns from the 12 words where it is the third key of the set (MS-3) | the other two spend as long as the wallet account can still be opened or the wallet sheet was kept |
| One key is stolen                                       | the thief spends once they have the device password | cannot spend alone                                                                                                                                                                       | cannot spend alone                                                                                 |
| DFX is gone                                             | the device spends in any wallet software            | the wallet sheet and two keys spend in any coordinator                                                                                                                                   | the same                                                                                           |

What the checks of the client do not find, and what does:

- **A compromised app.** It can show a wrong receive address in every configuration; only the check on the BitBox02
  (RCV-5) finds that, and only when the user makes it. In B it holds the wallet key, one of three. At a setup it can
  propose a key set with keys of its own. In C the comparison of the three keys on the displays of the BitBox02 (MS-3)
  finds that, because each key has its own device, which is why every BitBox02 registers before a setup ends. In B that
  comparison proves the two BitBox02 keys only: the third key reaches the devices and the wallet sheet through the app,
  so an app that puts a key of its own in the place of the wallet key is not found by it. Then two keys are the user's,
  the third is not, and the 12 words restore none of the set. The check that finds it is made outside the app (MS-3),
  and until the user has made it, the third key of a wallet of B is only as good as the app.
- **A wallet-api that answers another key set.** RCV-3 only finds an address that does not fit the keys wallet-api
  answered. Another key set is found on a BitBox02 that registered the true one: it does not hold the other account,
  so it asks to register, and the page tells the user to compare the keys with the kept wallet sheet and the other
  BitBox02, never with the page (MS-3). That comparison is the one check of this case.
- **A wallet-api that names a far index.** The checks compare an index with the addresses the same wallet-api lists,
  so a receive or a change address far beyond the used ones passes them. The script is the wallet's own and nothing
  is lost, but a coordinator with a gap of 20 finds such a coin only with a wider scan.
- **An account without a key.** It can watch a wallet whose public keys it knows. It cannot bind it, and once the
  holder has bound it, it can neither prepare from its coins nor take its addresses (POP-6).
- **The same key in two wallets.** A proof also takes the addresses from a wallet of another account that holds the same
  key in software, its own wallet or an imported seed, which have no proof: that wallet then prepares no payment from
  them. Only a holder of the key can cause it, and no coin is lost.
- **One key of a bound key set.** It cannot move the registration to another account: that needs two keys (POP-5).
- **Privacy.** wallet-api stores the public keys of a registered wallet. It therefore knows every address, the balance
  and the history of that wallet, as it does for the DFX Web Wallet's own wallet. It cannot spend.

## 4. Specification

### 4.1 Switches, signals and entry points

| Function                                                            | Page               | App switch          | wallet-api feature                    | Signal of wallet-api          |
| ------------------------------------------------------------------- | ------------------ | ------------------- | ------------------------------------- | ----------------------------- |
| A: add, overview, address check, remove                             | `/wallet/hardware` | `hardwareWallets`   | `walletManagement`                    | none: existing routes         |
| A: receive address of 4.5                                           | `/wallet/hardware` | `hardwareWallets`   | `walletManagement`                    | `receive` of the wallet       |
| A: proof, send, the refusal of a removal while a payment is pending | `/wallet/hardware` | `hardwareWallets`   | `walletManagement`, `hardwareWallets` | `device` of the wallet        |
| B and C                                                             | `/wallet/ultra`    | `ultra`             | `ultra`                               | `ownKeys` of the account view |
| The receive address follows a payment at once                       | both               | `walletLiveUpdates` | `liveUpdates`                         | none: existing routes         |
| Confirmation of a payment with passkey or password                  | both               | none                | `transactionPasskeyConfirmation`      | none: existing routes         |

- **SWI-1** No switch is added, in no repository.
- **SWI-2** The app offers a function only while its app switch is on, wallet-api reports its features as `true` in
  `features` of `GET /v1/wallet/config` (read with `isWalletFeatureEnabled`; absent, not loaded or `false` is off), and
  the answer the page loads carries the signal of the function (API-13). `/wallet/hardware` loads the wallet list once
  its app switch is on and wallet-api reports `walletManagement`. `/wallet/ultra` loads the Ultra account view once its
  app switch and wallet-api's `ultra` are on. A signal that is missing, also the 404 of a wallet-api without API-1,
  means that this wallet-api does not offer the function: the page then is today's page, without an error and without a
  request to a route that 5.1 adds. So no pull request of the app waits for one of wallet-api (CONTRIBUTING.md, "No app
  pull request waits for the backend"); the pull requests of the app enter these field signals in the list "How the API
  signals availability today" there, each when the app starts to read it: step 4 `receive`, `used` and `device`, step 7
  `ownKeys`.
- **SWI-3** Off stays what it is today: the route answers 404, the settings show no entry, no device SDK is loaded and
  no request is sent; the routes of wallet-api answer 403 `WalletFeatureDisabled`; a wallet registered while the feature
  was on stays synced and counted in the portfolio and the history. Two things change while wallet-api does not report
  `walletManagement`: `/wallet/hardware` shows "Hardware wallets are not available for this wallet right now." in place
  of today's load error, and it offers no device and sends no request in place of today's refused attempt to add one.
  While the config is still loading, the page shows its loading state and offers nothing; the sentence shows once the
  config is in without the feature or its load has failed.
- **SWI-4** The value of a switch in an environment is in `src/config/features/` of this repository and in
  `src/config/environments/` of wallet-api, and nowhere else.
- **SWI-5** `/wallet/ultra` keeps its two configurations with the DFX co-signer unchanged and adds B and C as
  configurations of own keys. Their views are steps of the page; no route is added.

### 4.2 Platforms and devices

- **PLT-1** A BitBox02 is offered where `src/hardware/platform-support.ts` offers it today: WebHID in Chromium-based
  desktop browsers. Elsewhere the page says why not. `bitbox02ConnectAuto` falls back to the BitBoxBridge where WebHID
  is missing; the bridge serves only the origins on its own list, so nothing here relies on it.
- **PLT-2** The lowest supported firmware is 9.29.0. Version 9.28.0 brought the Bitcoin security fixes for multisig key
  paths and previous transactions that the checks on the device rely on, and 9.27.1 the message signing below `m/48'` of
  4.4; 9.29.0 is the first release from there on for which the test list of `bitbox-api-rs` pins a simulator, so the
  cases of 6.3 run the lowest supported version itself. A later firmware release with a Bitcoin security fix raises it,
  and nothing lowers it. A device below it reads "Update the firmware of your BitBox02 in the BitBoxApp." and nothing is
  registered or signed.
- **PLT-3** A Ledger and a Trezor keep what `/wallet/hardware` does for them today. Their account shows the receive
  address of RCV-1 to RCV-4, which needs no device, and keeps today's check on the device, which then runs on the
  address of `receive.index`.
- **PLT-4** The pairing entry of `bitbox-api` (section 2) stays as it is: it holds no wallet datum, the BitBox02 sign-in
  of the main app shares it, and without it every connection asks for the pairing code again. The pull request of step 4
  enters it in item 4 of "The device never stores wallet data" with its exact content and its reason; that entry needs
  the owner's decision (8.1).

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
- **KEY-3** The path of KEY-2 is a new frozen derivation. It needs the owner's decision, written into the section
  "Frozen derivations and formats" of CONTRIBUTING.md in each of the three repositories: step 6 of section 7 enters it
  in DFXswiss/packages with its known-answer vectors, step 5 in DFXswiss/wallet-api and step 7 in this repository.
- **KEY-4** The wallet is the descriptor
  `wsh(sortedmulti(2,[f1/48h/ch/a1h/2h]K1/<0;1>/*,[f2/48h/ch/a2h/2h]K2/<0;1>/*,[f3/48h/ch/a3h/2h]K3/<0;1>/*))#checksum`:
  native segwit P2WSH, keys sorted per address (BIP-67), chain 0 receive and chain 1 change. Its identity is its set of
  three keys, whatever their order. `@dfx.swiss/wallet` writes the three keys in one fixed order, sorted ascending by
  the Base58 text of their extended public key, so one key set with the same origins has one checksum. It writes each
  fingerprint in lower case and each hardened step with `h`.
- **KEY-5** A take-over accepts that descriptor as text, pasted, typed or scanned: with `<0;1>/*`, or with `/0/*` or
  `/1/*` (stored as `<0;1>/*`); with `h`, `H` or `'`; with a fingerprint in upper or lower case; with its keys in any
  order; with or without its checksum, which is checked when present; white space is ignored. A descriptor of that form
  with a key that does not carry its origin with the path of the table above is refused with "Each key of the wallet
  needs its origin, for example [fingerprint/48h/0h/0h/2h]."; the example carries the coin type of the open network,
  `0h` on `Bitcoin` and `1h` on a test network. Anything else is refused with "Only a 2-of-3 native segwit multisig can
  be added: wsh(sortedmulti(2, …))."
- **KEY-6** Two keys of one set with the same master fingerprint are refused, by `@dfx.swiss/wallet` before a
  registration and by wallet-api at it (API-3): "Two keys of this wallet belong to the same device."
- **KEY-7** The wallet sheet is the descriptor of KEY-4 with its checksum. The last step of a setup and the view of the
  wallet show it, copy it and save it as a text file, and say why to keep it: without the public keys of the other
  two, two keys cannot rebuild the wallet outside DFX. The step does not block: the wallet is usable whether or not
  the sheet was saved (CONTRIBUTING.md, "No forced backup in the DFX Web Wallet").

### 4.4 Proof of possession

- **POP-1** A registration that can spend, a device account of A or a key set of B and C, is bound to a wallet account
  only with a signature by one of its keys over a challenge of wallet-api. Without it the registration is watch-only.
- **POP-2** The challenge is single-use, bound to the wallet account, the blockchain and the registration, and valid for
  five minutes, a setting of the deployment with that default; an account has at most five open ones, and one stays
  usable until a registration binds with it or it expires. Its message has one fixed form,
  `DFX Web Wallet key proof <checksum> <nonce>`: the eight characters of the checksum of the registration's descriptor
  and 32 lower-case hexadecimal characters. For a key set that descriptor is the one the challenge request carries,
  written in the form of KEY-4; for a device account it is the stored account key, written as
  `wpkh([fingerprint/84h/coinh/accounth]key/<0;1>/*)`. The message is no text of a sign-in or of an ownership statement,
  and the BitBox02 shows it.
- **POP-3** The signature is a Bitcoin signed message (the compact 65-byte form) of the P2WPKH key at
  `<account path>/0/0` of one key of the registration. wallet-api derives that public key from the registered account
  key and verifies the signature. For a device account that key can be the one the DFX sign-in of a BitBox02 signs with;
  the fixed form of POP-2, which the signer checks before it signs (PKG-2, PKG-3), keeps a proof from being a sign-in.
- **POP-4** In A the BitBox02 signs. In B the wallet key signs, without a device. In C the BitBox02 that registers
  last (MS-3) signs, and the page binds right after the signature.
- **POP-5** A binding belongs to one wallet account at a time, and a key set is also stored in one account only. A
  device account moves to another wallet account with a valid proof by its key. A bound key set moves only with valid
  proofs by two of its keys, the number that spends. The prepared payments of the earlier account for it are released.
  That account no longer lists a key set and keeps a device account as watch-only. A registration without a valid proof
  never binds and never blocks one with a proof.
- **POP-6** A valid proof makes the wallet account the owner of every address the registration derives, now and later.
  It replaces the ownership another account has for such an address, also one from a payment that account submitted, and
  goes ahead of an address request and of a descriptor of an account without a proof. Such an account still sees the
  addresses it watches, but it cannot prepare from their coins, and what it had prepared from them is released when the
  proof binds. With a move the ownership moves. A removal ends the binding and the ownership and deletes the
  registration with its addresses, as the delete of a wallet does today. The coins stay on the chain: whoever registers
  the wallet next gets its addresses and its history from wallet-api's scan (principle 3 of 3.1).

### 4.5 The receive address

- **RCV-1** The receive address of a wallet is the address of chain 0 at the first index after the highest index that
  has a transaction, 0 for a wallet without one. A transaction counts once the sync service has seen it, in the mempool
  or in a block. An index counts also where another wallet of the account holds its address.
- **RCV-2** wallet-api names it as `receive`, `{ index, address }`, in the view of an Ultra wallet and of an `xpub`
  wallet (API-1, API-2). Where it can name none, `receive` is `null` and the field `receiveMissing` beside it says why:
  `scanning` until the first scan of the wallet has ended, that is until the addresses after the last used one of chain
  0 are derived and synced for the first time, for a key set by the sync service and for an `xpub` wallet by the reads
  that add its addresses; `address-cap` for a watch-only `xpub` wallet whose missing addresses the wallet account's cap
  of requested addresses stops; `sync-error` where the sync service could not read an address of the wallet or reads one
  no more for its long history. The index is not capped at a fixed number for a key set and for a bound device account,
  so `address-cap` concerns a watch-only `xpub` wallet only. A gap that grows after a later payment does not bring
  `scanning` back: `receive` stays named, as the first index after the highest used one that wallet-api has synced.
- **RCV-3** The page shows the address that `@dfx.swiss/wallet` returns for the answer (PKG-9): the package derives the
  address at `receive.index` from the registered public keys and returns it only when it equals `receive.address` and
  when `receive.index` is higher than every index of chain 0 that the same answer lists as used. It is one after the
  highest of them (0 without one), except where another wallet of the account holds an address of the key in between,
  which the `xpub` wallet does not list (RCV-1). This holds for every wallet the two pages list, also an `xpub` wallet
  of another script type or without an origin. Else the page shows no address and "This wallet could not be loaded.
  Please try again." While `receive` is `null` the view shows no address and no error, and one line by `receiveMissing`
  (RCV-2): for `scanning` "This account has no address yet. Try again in a moment."; for `address-cap` "This wallet
  account already watches as many addresses as it can. No receive address is shown for this wallet."; for `sync-error`
  "No receive address is available for this wallet right now." A value of `receiveMissing` the app does not know, or
  none, reads the line of `sync-error`. A `receive` that is not `null` is shown whatever the sync state of the wallet
  says.
- **RCV-4** The Receive view follows the live version of `passkey-live.ts` like every screen of the open wallet: it
  loads the wallet again on every event of wallet-api, every 60 seconds while the stream is down, and when the window
  gets the focus. A `receive` with a higher index replaces the address, its QR code and what Copy and Share hand on, and
  a line says "The previous address was used. This is your new address." A `receive` with a lower index, after a payment
  that was replaced or dropped, replaces them the same way without that line. Without live updates the address changes
  when the view is opened and on "Reload data", the control both pages have (APP-1, APP-2). While `receiveMissing` is
  `scanning` the view loads the wallet again every five seconds by itself, also without live updates: an `xpub` wallet
  that was used before advances by one window of addresses with each read.
  Under the [hard rule on events](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based)
  the load every 60 seconds is the safety net of point 6: a broken stream is opened again after at most 30 seconds and
  delivers what was missed, and a change of the balance, the chain rows or a payment that the load finds first is logged
  as a defect of the event path (`noteNews` of `passkey-live.ts`). The load every five seconds is a defect to be
  repaired. It stands in for an event: the end of a scan has to reach the view as an event of wallet-api, and no read of
  the view may be what drives the scan.
- **RCV-5** "Check on BitBox02" shows the same address on the device: for A the address of the account, for B and C the
  address of the registered multisig account. The page compares the address the device returns with the address of its
  request, the one at the index it asked for, and not with the address the view shows by then; a difference reads "The
  device shows another address. Do not use this address." A result for an address that RCV-4 has replaced meanwhile is
  dropped, and the notice of RCV-6 stays for the new address. A connected BitBox02 that does not hold the account (A) or
  is not a key of the set (B, C) shows nothing and reads the sentence of HW-5 or of MS-6.
- **RCV-6** Until RCV-5 was done for the address that is shown, the Receive view says that only the check on the device
  of the account proves it; for an `xpub` wallet whose address no hardware signer can show (PKG-9), a key of another
  script type or without its BIP-84 origin, it says that the address cannot be checked on a device here. A new address
  has the notice again.
- **RCV-7** No view offers a second unused address: an address stays until it is used.

### 4.6 Configuration A: one BitBox02

- **HW-1 Add.** Connect the BitBox02 (pairing as today), read its account key, register it as an `xpub` wallet, then
  bind it with the proof of 4.4: the BitBox02 shows the message and the user confirms it. A wallet whose proof failed or
  was cancelled stays watch-only. An unbound wallet that carries `device` offers "Confirm with your BitBox02" while the
  connected BitBox02 holds its account key; the account of a Ledger or a Trezor and a key that was only pasted stay
  watch-only. An account that was used before is taken over with its coins: once its first scan has ended (RCV-2), the
  overview shows them and Receive shows the address after the highest used index.
- **HW-2 Overview.** The page lists the accounts from the wallet list alone. Opening an account loads its account view
  (`POST /v1/wallet/bitcoin/:blockchain/account` with the wallet's id as `importId`) and shows its balance (confirmed
  and unconfirmed), its history and its outgoing payments as that view answers them; a reload of an open account asks
  the list and that view side by side. An account whose account view answers 409 `TooManyAddresses` shows no balance and
  the line of `address-cap` (RCV-3). The views of `/wallet/hardware` have no Cancel and no Speed up control, on a
  payment out and on a payment in: these functions are not part of this specification (section 1).
- **HW-3 Receive.** Section 4.5.
- **HW-4 Send.** The form, the destination check, the fee choice and "Check the payment" are those of the DFX Web
  Wallet's own send. wallet-api prepares the payment from the coins of that device account and chooses its change
  address (API-6, API-7). The send of a device account (PKG-8), built in `wallet-client.ts`, checks the prepared
  payment, runs the confirmation of the payment, hands it to the BitBox02, which shows the recipient, the amount and the
  fee, and submits the signed payment. The result shows as the desk shows it. A lock of the wallet before the BitBox02
  has answered ends the send at once with the sentence of `sign-check-refused` and releases the payment: before the
  device is asked, by the check `BitcoinSend` makes today, and while the device holds the request, by PKG-8, which does
  not wait for the device. A payment that was prepared before a reload or a closed tab is released by the next prepare
  of that device account (API-6); the view starts a new payment. A second confirmation that the user declines or that
  fails releases nothing: the signed payment stays, the view shows the wallet's sentence for it and offers the
  confirmation again, and "Cancel" ends the send and releases the prepared payment.
- **HW-5 Send needs the device of the account.** A connected BitBox02 whose account key is not the wallet's reads
  "This BitBox02 does not belong to this account." and signs nothing.
- **HW-6 Remove.** The wallet is removed with the wallet list's delete; wallet-api refuses it while a payment of the
  wallet is prepared or queued (API-12). A prepared payment that was left behind (HW-4) ends with its lifetime; until
  then the removal reads the sentence of `WalletPaymentPending`.

### 4.7 Configurations B and C: set up and take over

- **MS-1 Choose.** `/wallet/ultra` offers "Two BitBox02 and this wallet" (B), "Three BitBox02" (C) and "Add an
  existing multisig wallet".
- **MS-2 New wallet: read the keys.** The user connects the BitBox02 one after the other; the page reads the master
  fingerprint and the key of KEY-1 of each and lists them. B takes two and adds the wallet key, C takes three. A
  BitBox02 that is already in the list reads "This BitBox02 is already part of the wallet. Unplug it and connect another
  one." The page asks for one BitBox02 at a time and says so: `bitbox-api` opens the first device the browser lists, so
  a second one that is plugged in is not reached.
- **MS-3 Register on every BitBox02.** A BitBox02 registers the multisig account when it is connected for a wallet that
  it does not hold yet: it shows the threshold and the three keys, and the user confirms. The page says to compare the
  three keys on the device with the keys the other BitBox02 show and, once it exists, with the kept wallet sheet, never
  with the page alone. The name it registers is `DFX Multisig <checksum>`, the checksum of the wallet sheet. A setup
  ends only when every BitBox02 of the set has registered: the last one read registers while it is still connected, the
  others are connected once more. A BitBox02 that already holds the account, for example from another coordinator, asks
  nothing (proof 8 of 8.2). The firmware stores a limited number of multisig accounts (25); a registration it refuses
  for that shows the device error, and the setup does not end. In B the two BitBox02 vouch for their own keys only. The
  setup of B therefore says how to check the third key without the page: another coordinator derives the account key at
  `m/48'/coin'/0'/2'` from the 12 recovery words, and that key is one of the three the BitBox02 show.
- **MS-4 Bind.** Right after the last BitBox02 of MS-3 has registered the account, the page stores the key set at
  wallet-api, unbound, and binds it with the proof of POP-4, as a take-over does (MS-6); in C that BitBox02 signs the
  proof. A setup whose proof is not given leaves the key set unbound (MS-19).
- **MS-5 Show the sheet.** KEY-7 ends the setup.
- **MS-6 Take over.** The view shows the wallet key with its origin and Copy, so another coordinator can build a wallet
  that holds it; the key the view shows is checked against the recovery words as MS-3 says. The user enters the
  descriptor (KEY-5). The page lists its three keys, marks the wallet key where it is one of them, and stores the key
  set at wallet-api, unbound at first (MS-19). Where another wallet account holds the key set, wallet-api refuses that
  store (409 `DescriptorRegisteredElsewhere`) and the page goes on to the proof without it. With the wallet key in the
  set the page binds at once; otherwise the user connects one BitBox02 of the set, which registers the account when it
  does not hold it yet (MS-3) and signs the proof. One proof binds a key set that no account has bound, also one that
  another account stored without a proof. For a key set that another account has bound wallet-api asks for a second key
  (`SecondProofRequired`, POP-5): another BitBox02 of the set, or the wallet key. When the challenge has expired before
  the second key has signed (`ProofInvalid`), the page asks for a new one and both keys sign again. A take-over whose
  proof is not given leaves the key set unbound, or not stored where another account holds it. A BitBox02 whose key is
  not in the set reads "This BitBox02 is not part of this wallet."
- **MS-7 A key of another maker** in a taken-over set is accepted: the wallet works with every two keys that are a
  BitBox02 or the wallet key.
- **MS-8 Limits.** wallet-api keeps its limit of five key sets per account and blockchain and answers its code.

### 4.8 Configurations B and C: overview, receive, send, remove

- **MS-9 Overview.** Each wallet shows its balance, its history and its outgoing payments as wallet-api's account view
  answers them, and a queued payment of the account as the desk shows it. Beside the balance it shows `spendable` of the
  view (API-1), the confirmed amount that no payment holds.
- **MS-10 Receive.** Section 4.5. Any BitBox02 of the set makes the check of RCV-5; one that does not hold the account
  registers it first (MS-3).
- **MS-11 Prepare.** The form, the destination check and the fee choice are those of the DFX Web Wallet's own send.
  wallet-api prepares the payment (5.1). `@dfx.swiss/wallet` checks it before any key signs (PKG-4). Where "send all"
  needs more inputs than one payment takes (API-9), the page offers the highest amount one payment can send. An Ultra
  prepare spends confirmed outputs only (section 2), so the amount that can be sent is not the balance: the form takes
  `spendable` of the view (API-1) as its upper bound, "send all" asks wallet-api to send all it can, and a wallet that
  holds coins while `spendable` is 0 reads "Your coins cannot be sent yet: they are unconfirmed or held by a payment
  that is not final."
- **MS-12 Confirm.** "Check the payment" shows the recipient, the amount, the fee and its rate, the change, the time
  until which the payment can be signed, and "0 of 2 signatures". The confirmation of the payment runs before the
  first key signs: with the passkey for an account with a passkey, also one with a password wallet, and with the
  password for an e-mail account.
- **MS-13 Sign.** In B the wallet key signs first, without a prompt of its own; then one BitBox02 signs. "Sign with two
  BitBox02 instead" leaves the wallet key out. In C two BitBox02 sign one after the other, one connected at a time
  (MS-2). The page finds the key of a connected BitBox02 by its fingerprint and its key; the BitBox02 shows the
  recipient, the amount and the fee. Every signer signs the prepared payment. The page sends the first signed payment to
  `combine`, then the `psbt` of that answer together with the second signed payment, and shows the count wallet-api
  answers each time. A device that fails or is unplugged before the first signature releases the payment; after it, the
  first signature stays and another BitBox02 can sign.
- **MS-14 Two different keys.** A BitBox02 that has signed reads "This BitBox02 has already signed. Unplug it and
  connect another one." and is not asked again.
- **MS-15 Submit.** With two signatures on every input the page submits with the confirmation of MS-12. When that
  confirmation has expired by then (API-15), the send asks for it once more and then submits. The result shows as the
  desk shows it. A second confirmation that the user declines or that fails releases nothing: the signatures stay, the
  view shows the wallet's sentence for it and offers the confirmation again, and "Cancel" ends the send and releases the
  prepared payment. A lock or a browser that goes offline in that state ends the send (MS-18, 4.9) and is no failed
  confirmation.
- **MS-16 Lifetime.** A prepared multisig payment can be signed for 60 minutes. After that the signing view shows the
  sentence the wallet has for an expired payment today (`prepare-expired`, `PrepareExpired`). After it, and after a
  reload, which drops the signatures held in the tab, the page starts a new payment. A prepared payment that wallet-api
  still lists for the wallet is shown with "Discard", which cancels it
  (`POST /v1/wallet/bitcoin/:blockchain/prepare/:prepareId/cancel`); the page prepares no second one beside it. The idle
  lock of the wallet stays as it is: a request that waits at a BitBox02 is no activity on the page, so a wallet left
  without input locks before the 60 minutes end and the send ends as MS-18 says; the signing view says so beside the
  time.
- **MS-17 Remove.** "Remove from this account" deletes the registration at wallet-api, which refuses it while a
  payment of the wallet is prepared or queued. The coins stay where they are; adding the wallet again finds them.
- **MS-18 Lock.** A lock of the wallet (idle, another tab, a sign-out) between the confirmation and the last signature
  ends the send at once, also while a BitBox02 holds a request: the send does not wait for the device, no further key
  signs, whatever the device answers later is dropped (PKG-5), the page shows the sentence of `sign-check-refused`, and
  the signatures of the tab are gone. Before the first signature the prepared payment is released; after it, it stays at
  wallet-api and is offered with "Discard" when the wallet is open again. A lock after the last signature, while the
  second confirmation is open (MS-15), ends the send as well: the signed payment is dropped and the prepared payment
  stays for "Discard".
- **MS-19 A key set that is not bound** (`bound: false`) shows its balance, its history and its receive address and
  offers no send and no amount that can be sent. It offers the proof of MS-6: with the wallet key at once, else with a
  BitBox02 of the set.

### 4.9 Errors and the view without internet

Every refusal of wallet-api is read by its code and shown as the wallet shows refusals today
(`passkey-error-text.ts`), and so are `sign-check-refused`, `prepare-expired` and `prepare-changed` of the package.
The device errors are those of `DEVICE_ERROR_TEXT` in `src/hardware/device-transport.ts`.
Sentences of these flows, new unless the row names an existing one:

| Condition                                                                           | Sentence                                                                                                      |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Firmware below PLT-2                                                                | Update the firmware of your BitBox02 in the BitBoxApp.                                                        |
| wallet-api does not report `walletManagement` (SWI-3)                               | Hardware wallets are not available for this wallet right now.                                                 |
| A prompt is refused on the BitBox02 (PKG-3)                                         | You declined on the BitBox02. Nothing was signed or stored.                                                   |
| The BitBox02 is not a key of the wallet                                             | This BitBox02 is not part of this wallet.                                                                     |
| The BitBox02 is another account than the device account                             | This BitBox02 does not belong to this account.                                                                |
| The same BitBox02 again in a setup                                                  | This BitBox02 is already part of the wallet. Unplug it and connect another one.                               |
| The same BitBox02 again while signing                                               | This BitBox02 has already signed. Unplug it and connect another one.                                          |
| Two keys of one device (`KeyFingerprintRepeated`)                                   | Two keys of this wallet belong to the same device.                                                            |
| Not a supported descriptor                                                          | Only a 2-of-3 native segwit multisig can be added: wsh(sortedmulti(2, …)).                                    |
| A key of the descriptor without its origin (KEY-5)                                  | Each key of the wallet needs its origin, for example [fingerprint/48h/0h/0h/2h].                              |
| A second key is needed (`SecondProofRequired`)                                      | Another wallet account uses this wallet. Confirm with a second key to move it.                                |
| The proof is wrong, used or expired (`ProofInvalid`)                                | This confirmation could not be checked or is no longer valid. Please confirm again.                           |
| The registration is not bound to this account (`ProofRequired`)                     | This wallet is not confirmed for this account. Confirm it with its key to send.                               |
| Too many open proof requests (`ProofRateLimited`)                                   | The sentence the wallet has for a rate limit (`PASSKEY_ERROR_RATE_LIMITED`).                                  |
| A payment of the wallet is prepared or queued (`WalletPaymentPending`, HW-6, MS-17) | The sentence the wallet list has for that code.                                                               |
| The limit of key sets is reached (`TooManyDescriptors`, MS-8)                       | This account already has the most multisig wallets. Remove one to add another.                                |
| The proof message has not the form of POP-2                                         | This request could not be checked. Nothing was signed.                                                        |
| The prepared payment does not match the entry (PKG-4)                               | This payment does not match what you entered. Nothing was signed.                                             |
| The multisig wallet holds coins and none can be spent now (MS-11)                   | Your coins cannot be sent yet: they are unconfirmed or held by a payment that is not final.                   |
| The address differs (RCV-3, RCV-5)                                                  | The texts of RCV-3 and RCV-5.                                                                                 |
| The receive address has changed (RCV-4)                                             | The previous address was used. This is your new address.                                                      |
| No receive address: the wallet is still scanned (`scanning`, RCV-3)                 | The sentence `/wallet/hardware` has today: This account has no address yet. Try again in a moment.            |
| No receive address: the cap of the wallet account (`address-cap`, RCV-3)            | This wallet account already watches as many addresses as it can. No receive address is shown for this wallet. |
| No receive address: the wallet could not be read (`sync-error`, RCV-3)              | No receive address is available for this wallet right now.                                                    |
| The BitBox02 still shows a request that was given up (APP-3)                        | The BitBox02 still shows an earlier request. End it on the device or unplug it, then connect again.           |
| No internet                                                                         | Your own-key wallets are not available offline.                                                               |

The display cache of the offline view (CONTRIBUTING.md, "The device never stores wallet data", item 5) is not extended
(decision 11 of 8.1): it gets no entry of its own for the wallets of this document, no key set, address, wallet sheet or
prepared payment. It keeps what the desk shows, and the desk's total, holdings and history count the coins and payments
of a registered device account and key set as those of every wallet of the account, so the cache holds them in that sum
and those rows only. Without internet `/wallet/hardware` shows no balance, history or address, only the last sentence of
the table, and so do the own-key steps of `/wallet/ultra` while the switch `walletOfflineView` is off. While it is on,
the offline view of the desk takes the place of `/wallet/ultra` as of every page of the desk and shows an own-key wallet
in that sum and those rows only. A send that runs when the browser goes offline ends as at a lock (PKG-8 for A, MS-18
for B and C): no further key signs, whatever a device answers later is dropped, and the signatures of the tab are gone.
A release that cannot reach wallet-api is left to the lifetime of the prepared payment; back online, the next prepare of
a device account releases it (API-6), and a multisig payment is offered with "Discard" (MS-16).

## 5. What each part provides

### 5.1 wallet-api

Every route answers from the database of wallet-api only and within its maximum response time, that of its row in
wallet-api's list (section 6.6). The two calls that 6.6 names were recorded as violations before 2026-12-30, against the
bounds of that time; since then they are judged like every other one, by the maximum of their row. The recorded figure
of the account view is within it, and that of `submit` of the Ultra routes with 200 inputs stays over it. A new
field and a new route change nothing for an app that does not know them. These items change what an existing route does:
API-1 (the account view of an account without a key set), API-3 (a key set without a proof no longer prepares, and the
refusal of KEY-6), API-4 (the fields `watchOnly`, `readOnlyReason` and `spendableScriptTypes` of a bound `xpub` wallet),
API-7 (which change address a payment takes), API-8 (60 minutes in place of ten), API-9 (a lower bound of inputs),
API-12 (a refusal of the delete) and API-14 (`prepare` of an account without the proof). No app in use is affected,
because no app registers a key set, prepares a payment of one or sends from an `xpub` wallet today.

- **API-1 Account view of Ultra wallets.** `POST /v1/wallet/ultra/:blockchain/account` without `id` answers 200 also for
  an account without a key set, with `wallets: []`, and 404 `DescriptorNotRegistered` only for an `id` the account does
  not hold. Each wallet carries `receive` and `receiveMissing` (RCV-2), and each row of `addresses` carries `chain` and
  `index`. Each wallet also carries `spendable`: the sum of its confirmed outputs that no payment spends or reserves,
  and 0 for a key set that is not bound. A payment sends at most this amount less its fee, and less where API-9 bounds
  it. wallet-api keeps for a key set that its first scan has ended (RCV-2).
- **API-2 Receive address of an `xpub` wallet.** The `Wallet` of the wallet list carries `receive` and `receiveMissing`
  (RCV-2), and each row of its `addresses` carries `used`, as the rows of the account view do. wallet-api keeps for an
  `xpub` wallet that its first scan has ended (RCV-2).
- **API-3 Proof for an Ultra key set.** `POST /v1/wallet/ultra/:blockchain/descriptor/challenge` `{ descriptor }`
  answers `{ challengeId, message, expiresAt }` (POP-2); a sixth open challenge of the account answers 429
  `ProofRateLimited`. `POST …/descriptor` takes `challengeId` and `proofs`, `[{ fingerprint, signature }]`: one entry
  binds a key set that no account has bound, two entries of different keys move a bound one (POP-5). One valid entry for
  a key set that another account has bound answers 409 `SecondProofRequired`, and the challenge stays usable. Without
  `proofs` it stores the key set unbound: the account view lists it with `bound: false`, and `prepare` answers 409
  `ProofRequired`; for a key set another account holds it answers 409 `DescriptorRegisteredElsewhere` as today. A wrong,
  expired or used proof answers 400 `ProofInvalid`, and two keys with one master fingerprint answer 400
  `KeyFingerprintRepeated` (KEY-6). A key set stored before this item existed is unbound. The registration keeps the
  descriptor text of the request that bound or moved it.
- **API-4 Proof for a device account.** `POST /v1/wallet/wallets/:id/device/challenge` and
  `POST /v1/wallet/wallets/:id/device` `{ challengeId, signature }` do the same for an `xpub` wallet that can be a
  device account: script type `wpkh`, an origin with the BIP-84 account path of its network (`84h/coinh/accounth`) and a
  master fingerprint other than the placeholder `00000000` that wallet-api stores for a key without an origin. One valid
  proof binds it, also when another account had bound the same key. They need the features `walletManagement` and
  `hardwareWallets`. The `Wallet` then answers `device: { bound: true }`, `watchOnly` false, `readOnlyReason` null and
  `spendableScriptTypes` `["wpkh"]`, and its addresses no longer count toward the account's cap of requested addresses,
  as those of a registered descriptor.
- **API-5 Move.** POP-5, in one database transaction.
- **API-6 Payment of a device account.** `POST prepare` takes `importId` of a bound `xpub` wallet in place of
  `addresses` and `changeAddress`, with `bip32Derivation: true`. It spends the coins of that wallet only, chooses the
  change (API-7) and carries the derivation of every input and of the change from the wallet's account key and the
  stored `chain` and `index`. An `xpub` wallet that is not bound answers 409 `ProofRequired`. The prepared payment and
  its outgoing payment carry the wallet's id, and `POST account` with that `importId` lists them as `outgoing`. A
  prepare with `importId` releases the account's earlier unsubmitted prepared payments of that wallet, as a prepare does
  today for its `addresses`.
- **API-7 Change address.** The change of a payment of an Ultra wallet and of a device account is the first address of
  chain 1 without a transaction that no prepared payment that can still be submitted and no payment that is queued or
  broadcast uses.
- **API-8 Lifetime and listing.** A prepared payment of an Ultra wallet can be submitted for 60 minutes; the time is a
  setting of the deployment with that default. The view of an Ultra wallet lists its prepared payments that can still
  be submitted as `prepared`, `[{ preparedId, expiresAt, destination, amount, fee }]`.
- **API-9 Inputs.** A prepared payment of an Ultra wallet has at most as many inputs as wallet-api verifies within
  the maximum response time of `combine`: the bound is the highest number of inputs whose signatures `combine` verifies
  within that time at a volume like production's (6.6), a constant beside `MAX_INPUTS`. More answers `TooManyInputs`
  with `max`, the highest amount one payment of the wallet can send.
- **API-10 Remove a key set.** `POST /v1/wallet/ultra/:blockchain/descriptor/delete` `{ id }` answers 204 and deletes
  the registration with its binding, its addresses and the ownership of POP-6; 409 `WalletPaymentPending` while a
  payment of it is prepared or queued; 404 `DescriptorNotRegistered` for an id the account does not hold. The id is in
  the body, as in the account view.
- **API-11 Stored.** wallet-api stores the binding of a registration (the account and that proofs bound it) and the open
  challenges. It stores no name and no signature of a payment that is not submitted. It also stores that the first scan
  of a key set and of an `xpub` wallet has ended (API-1, API-2).
- **API-12 Remove a device account.** `POST /v1/wallet/wallets/:id/delete` answers 409 `WalletPaymentPending` for a
  bound `xpub` wallet while a payment of it is prepared or queued; else it also ends the binding and the ownership of
  POP-6.
- **API-13 Signals.** A wallet-api that has API-2 answers the keys `receive` and `receiveMissing` and, in each address
  row, `used` in every `xpub` wallet. One that has API-2, API-4 to API-7, API-11, API-12, API-14 and API-15 for a device
  account answers the key `device`, `{ bound }`, in every `xpub` wallet that can be a device account (API-4). One that
  has API-1, API-3, API-5, API-7 to API-11, API-14 and API-15 for a key set answers `ownKeys: true` beside `wallets` in
  the Ultra account view, also for an account without a key set. The pull request that completes a group adds its
  signal, not an earlier one.
- **API-14 Ownership.** POP-6: `prepare` spends and reserves the coins of a bound registration only for its account,
  whatever another account asked for or registered without a proof: such an account's `prepare` answers 409
  `AccountSyncPending` for these addresses, as today for an address it may not spend from.
- **API-15 Lifetime of a confirmation.** The answer of `confirm/begin` carries `expiresAt`. The lifetime is one setting
  of the deployment with the default of five minutes; it sets the lifetime of the passkey challenge and of the password
  challenge of an e-mail account alike. The password confirmation of an e-mail account keeps the form it has, without
  that field.

### 5.2 DFX packages

- **PKG-1 Multisig module** in `@dfx.swiss/wallet`: reads the descriptor forms of KEY-5 for every network, answers the
  form of KEY-4 with its fixed key order and its checksum, derives the address and the witness script of a chain and
  index, finds the position of a key in the set, refuses KEY-6, and refuses a setup of B whose key set does not hold the
  wallet key. It is the one implementation the DFX Web Wallet uses; `@dfx.swiss/bip322-multisig` keeps its own reader
  and is not changed.
- **PKG-2 Wallet key.** The derivation of KEY-2, its account key with origin for the descriptor, the signature of a
  multisig input (`SIGHASH_ALL`) and the signed message of POP-3. It signs a message only when it has exactly the form
  of POP-2 with the checksum the package computed from its own descriptor, and only for a key set that holds the wallet
  key. The private key stays in the key ring and is wiped with it.
- **PKG-3 BitBox02 signers** in `@dfx.swiss/wallet/hardware`, on `@bitboxswiss/bitbox-api` (proof 11 of 8.2): the signer
  of the single-key account also signs the message of POP-3. A multisig signer reads fingerprint and key, asks whether
  the account is registered and registers it (MS-3) with the key form `autoXpubTpub`, so the device shows the keys as
  the wallet sheet writes them, shows an address of the registered account, signs a payment with the multisig script
  configuration, and signs the message of POP-3 with its key below `m/48'`. Both hand a message to the device only when
  it has exactly the form of POP-2 with the checksum the package computed, and both refuse a firmware below PLT-2. Both
  end every pending device call themselves with the device error when the close callback of the connection fires, which
  is when a BitBox02 is unplugged, and when the caller disconnects the signer, whatever the library does with that
  call; the same BitBox02 connects again afterwards (proof 11 of 8.2). Both tell a refusal typed on the device apart
  from a device chooser that was closed, with a code for each, so the page shows the sentence of 4.9 for the refusal.
- **PKG-4 Check before a signature of a multisig payment.** No key signs before all of this holds for the prepared
  payment: the outputs are exactly the recipient with the amount the user entered and at most one change output, or
  for "send all" the recipient alone with the sum of the inputs less the fee; the change script is the wallet's own
  at the chain 1 index its derivation names, and that index is one of the unused chain 1 addresses the wallet's view
  lists; every input carries the previous transaction, whose output is the spent amount and the wallet's own script
  at the input's chain and index; the fee is the sum of the inputs less the outputs, equals the fee wallet-api named
  and stays within the fee limits of the DFX Web Wallet's own send; every input signs `SIGHASH_ALL`; the transaction
  id is the prepared one.
- **PKG-5 Send of a multisig wallet.** One class beside `BitcoinSend` runs prepare, PKG-4, the gate of the transaction
  confirmation, the signers in turn, `combine` after each one as MS-13 says, and `submit`. It takes only verified
  signatures from a signer's answer, runs `beforeSign` before every signer as `BitcoinSend` does before its one, and
  releases the prepared payment when a step fails before the first signature. It re-checks the prepared payment before
  every signer as `BitcoinSend` does (`prepare-changed`, `prepare-expired`). Until the submit starts, the wallet client
  can end it, which it does at the end of the session and when the browser goes offline (4.9): the send then ends at
  once with `sign-check-refused`, without waiting for a signer, releases the prepared payment where no signature is in
  yet, and drops whatever a signer answers or throws later (MS-18). Ended while the second gate is open, it ends with
  the same code, drops the signed payment and releases nothing; a session that ends during `submit` leaves the result to
  the submit, as in `BitcoinSend`. A `TransactionConfirmationRequired` at `submit` is handled as in `BitcoinSend`: the
  prepared payment is released. It runs the gate once more before `submit` when the `expiresAt` of its confirmation
  (API-15) has passed, and once when wallet-api refuses the confirmation at `submit` (`TransactionConfirmationInvalid`)
  after the signatures are in; neither releases the prepared payment. A second gate that is declined or fails releases
  nothing either: the class keeps the signed payment and lets the caller run the gate again or cancel (MS-15). The
  password confirmation of an e-mail account carries no `expiresAt`, so such an account reaches the second gate through
  that refusal only.
- **PKG-6 Client types** in `@dfx.swiss/core` for API-1 to API-15, their codes included.
- **PKG-7 The app adds nothing to these flows** (CONTRIBUTING.md, "Contracts with wallet-api and the DFX packages");
  it holds for steps 4 and 7 of section 7.
- **PKG-8 Send of a device account.** `BitcoinSend` with `account` and `signer` sends `importId` in place of the
  caller's addresses and change address (API-6). In place of the caller's address list it checks that every input and
  the change are the account's own at the path their derivation names, chain 0 or 1 for an input and chain 1 for the
  change, and that the change index is one of the unused chain 1 addresses the wallet lists; every other check of
  `BitcoinSend` stays. The wallet client can end it, which it does at the end of the session and when the browser goes
  offline (4.9): while the signer holds the request the send then ends at once with `sign-check-refused` and releases
  the prepared payment, without waiting for the signer, and drops whatever the signer answers or throws later. It runs
  the gate once more before `submit` in the same two cases as PKG-5 and keeps the signed payment when that second gate
  is declined or fails, as PKG-5 does. Ended while the second gate is open, it ends with the same code and drops the
  signed payment; the prepared payment is left to the next prepare of the wallet (API-6).
- **PKG-9 Receive address.** One function takes the view of a wallet and returns the address to show or refuses, by the
  rule of RCV-3. It derives a key set with PKG-1 and an `xpub` wallet from its account descriptor, for each script type
  wallet-api stores (`wpkh`, `tr`, `sh-wpkh`, `pkh`), with or without an origin. It also answers whether a hardware
  signer can show the address of an `xpub` wallet: its account descriptor is `wpkh` with its BIP-84 origin and a
  fingerprint that is no placeholder.
- **PKG-10 Calls of the pages.** `useWalletApi` of `@dfx.swiss/react`, from which `/wallet/hardware` takes its calls,
  offers the calls of API-4 and API-12 and the account view of a listed wallet (HW-2); the calls of a key set go through
  the `WalletApi` of `wallet-client.ts`.

### 5.3 App

- **APP-1** `/wallet/hardware`: HW-1 to HW-6 on the existing page. The page runs the live updates of the open session
  itself (`usePasskeyLiveUpdates`) and has the control "Reload data".
- **APP-2** `/wallet/ultra`: MS-1 to MS-19 as steps of the existing page, beside the two co-signer configurations. The
  page loads the Ultra account view as SWI-2 says; its own-key views follow the live updates of the open session and
  have the control "Reload data", as APP-1 says.
- **APP-3** `src/hardware/`: the multisig signer of PKG-3 through `openDeviceTransport`, with the errors of 4.9. The
  module still loads only the hardware signers of `@dfx.swiss/wallet` and uses no network global;
  `src/__tests__/passkey-wallet-api-only.test.ts` names the new imports. The views of B and C that talk to a device are
  `passkey-hardware-*` files, which alone may import `src/hardware/` (CONTRIBUTING.md, "Wallet client rule");
  `passkey-ultra.tsx` renders them. `openDeviceTransport` passes the signer the close callback of the connection, and a
  page disconnects a signer it gives up, so no view waits for a device that is gone (PKG-3). Where a BitBox02 refuses a
  new connection because it still shows the prompt of a request that was given up, the view shows the sentence of 4.9
  for it.
- **APP-4** Every send signs through `wallet-client.ts` and carries the transaction gate and `openSessionCheck`, for a
  passkey session and for an e-mail session (CONTRIBUTING.md, "A feature switch exists only once"). The pull requests of
  steps 4 and 7 change the sentence there that says the DFX Ultra page and the hardware wallets page send nothing, and
  describe there the second confirmation before the submit of a device account and of a multisig payment and the end of
  a send at a lock while a device holds the request (PKG-5, PKG-8). Both new sends mark a refused submit of an e-mail
  session and forget the kept state of `transactionPasskeyConfirmation` after `TransactionConfirmationRequired`, as
  `gatedSend` does for today's send. The wallet client ends a running send at the end of the session and on the
  browser's offline event; the page then shows the sentence of `sign-check-refused` or the offline sentence.
- **APP-5** No new place on the device: no key set, address, signature or prepared payment in a store, the URL or the
  history state. The pairing entry of PLT-4 is the one place of these flows. Without internet the pages show what 4.9
  says.
- **APP-6** Every text is a translation key in every language of the app. The pages follow the navigation, overlay
  and colour rules of CONTRIBUTING.md and lead nowhere into the main app.
- **APP-7** Every changed screen and state has its baseline, its entry in `e2e/visual/passkey-catalog.json` and its
  entry in `scripts/handbook/metadata.json`, each for a PRF session and a password session where they differ.

## 6. Tests

### 6.1 Rules

- Every function leaves its pull request with complete tests: 100 % of statements, branches, functions and lines of
  every file it touches, in this repository, in DFXswiss/packages (its coverage gate, without a new exemption) and in
  DFXswiss/wallet-api (the gate of `jest.sync.config.js`).
- A website function is covered only by a real test through the full-stack harness: the real app, front-api,
  wallet-api with its database and sync service, and the regtest chain. What is replaced lies outside the function: the
  USB connection and the device, by the firmware simulator of the maker.
- A unit test sets both positions of a switch and the missing signal of SWI-2 itself. A full-stack case follows the
  app switch, wallet-api's features and the signals of the stack it runs on (`followSwitch`, `followWalletApiFeature`)
  and proves what that position defines; it is never skipped. A position no stack of the harness has is proven by the
  unit tests of the app and the packages and by wallet-api's own tests. This is the rule of the harness cases; the
  shared spec of 6.5 reads the switches with `featureSwitch()` and may skip as `docs/test-environments.md` describes.
- Every flow runs with a PRF session and a password session, every send also with an e-mail session.
- No test asserts a time bound (section 6.6).

### 6.2 Unit tests

| Repository          | What is proven                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| DFXswiss/packages   | PKG-1 against known-answer vectors of descriptors, checksums and addresses for every network, the same vectors wallet-api's parser passes; PKG-2 against known-answer vectors of the derivation and of signatures, and its refusal for a key set without the wallet key; PKG-3 against a stand-in of `bitbox-api` for every call and every error, the refusal on the device and a call that never answers after an unplug and after a disconnect included; a message that has not the form of POP-2; every refusal of PKG-4 and PKG-8, the change index outside the listed addresses included; every step and failure of PKG-5 and of the send of PKG-8, an expired and a changed prepared payment before a signer, the expired confirmation with and without `expiresAt` and a lock while a signer holds the request included; PKG-9 for a key set and for every script type of an `xpub` wallet, with and without an origin, with a differing address, an index at or below a used one the answer lists, and `receive` null with each value of `receiveMissing`; a second gate that is declined or fails, with the signed payment kept; an end that the wallet client orders, at a lock and offline, also while the second gate is open; whether a hardware signer can show the address of an `xpub` wallet; `TransactionConfirmationRequired` at the submit of a multisig payment |
| DFXswiss/wallet-api | API-1 to API-15 against a real database: the account view of an account without a key set; the receive index for unused, used, mempool and out-of-order addresses, for an address another wallet of the account holds and after a payment that was replaced, and `receive` null with each of its three causes, a bound device account with a sync error included; the proof with a valid, wrong, expired and reused challenge and the sixth open one; the store of a key set that another account holds, with and without a proof; the move with one and with two proofs; the ownership against an account that asked for the addresses, registered without a proof or submitted a payment from them before; the change rule with live prepared and queued payments; the lifetime of a prepared payment and of a passkey and a password confirmation; both removals with their refusal and what they delete; both positions of every feature; a prepare with `importId` that releases the earlier prepared payment; `scanning` of an `xpub` wallet that was used before; `spendable` of an Ultra wallet with confirmed coins, unconfirmed coins, a coin that a payment in the mempool spends and a reserved coin; `receive` named after the first scan while the gap grows after a payment; `spendable` 0 for a key set that is not bound                                            |
| DFXswiss/app        | every state of the views of 4.6 to 4.8, an unbound key set, a key set another account holds and a lock during a send included; SWI-2 with the switch on, off, absent and not loaded, with each signal present and missing and with the 404 of the account view; every sentence of 4.9; the Receive view with the address the package returns, with its refusal and without an address for each value of `receiveMissing`; RCV-4 with an event, without the stream and without live updates, with a rising and a falling index; the view without internet in both positions of `walletOfflineView`; a send that runs when the browser goes offline; a multisig wallet that holds coins with `spendable` 0; the notice of RCV-6 for an account of each kind; the marks of a refused submit of an e-mail session (APP-4); an unknown and a missing value of `receiveMissing`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

The address vectors are made with Bitcoin Core (`deriveaddresses`) and say so.

### 6.3 Full-stack tests with the BitBox02 simulator

- **Devices.** The harness has the simulators, their seeds, the relay with its hold and the `navigator.hid` of the page
  (`docs/test-architecture.md`, "The BitBox02 full-stack cases run the maker's firmware simulators"). `bitbox02-a` to
  `-c` stand for the three BitBox02 of a wallet, `bitbox02-d` for a foreign device and `bitbox02-old` for the firmware
  refusal of PLT-2. The hold stands for a device that waits for its user in PW-HW-002, PW-HW-004, PW-HW-008, PW-HW-016,
  PW-HW-019, PW-HW-029, PW-HW-030, PW-HW-033, PW-MS-009, PW-MS-031, PW-MS-036, PW-MS-042 and PW-MS-044.
- **Stacks.** The cases run on the regtest chain of the harness, on its isolated loc builds (`frontend-locdev` with
  `wallet-api-locdev`, `frontend-locstg` with `wallet-api-locstg`) and on the loc pair, each in the position that stack
  has (6.1). The pending cases of `e2e-stack/specs/hardware-wallet.spec.ts` (a registered device account, a payment from
  it) are replaced by the PW-HW cases of the BitBox02, and the comment there that wallet-api#95 prepares payments of an
  `xpub` wallet goes with them; a Ledger still has none. The stand-in of Trezor Suite is extended to answer the
  addresses of the regtest account at every chain and index (PW-HW-012).
- **Time.** On these stacks the harness sets the three lifetimes that are settings of the deployment: the confirmation
  of a payment (API-15) to one minute, a proof challenge (POP-2) to two and a prepared multisig payment (API-8) to
  three. PW-HW-016, PW-HW-033, PW-MS-025 and PW-MS-051 wait out the confirmation, PW-MS-043 the challenge and PW-MS-016
  the prepared payment.
- **Stream.** For PW-HW-021 and PW-MS-040 the case cuts the event stream of the page in the browser and nothing else,
  which stands for a connection that drops the stream: the poll of RCV-4 is then the one thing that loads the wallet
  again by itself.
- **What a case asserts.** The address on the page, the address the device printed and the address Bitcoin Core derives
  from the descriptor (`deriveaddresses` of the harness's node) are equal. The recipient, the amount and the fee the
  device printed are those of the page, and it printed no screen for the change output. The node accepts and mines the
  submitted payment, and the recipient wallet of the node holds the amount.
- **Declared.** Each step enters its cases in `docs/test-architecture.md` with what a green run does not prove (6.7).

### 6.4 Scenarios

The pull request that builds a scenario adds it to `docs/passkey-wallet-scenarios.md` under these IDs, with its case.
The catalogue reserves the areas HW and MS and the IDs PW-OFF-012 to PW-OFF-015 for them.

| ID         | Configuration | Scenario                                                                                                                                                     | Expected                                                                                                                                                                                                                                     |
| ---------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PW-HW-001  | A             | add a BitBox02 and confirm the proof                                                                                                                         | the account is listed and can send                                                                                                                                                                                                           |
| PW-HW-002  | A             | the proof is left open by leaving the page while the BitBox02 holds the request (needs proof 11), and refused on the BitBox02 (needs proof 6)                | the account is watch-only and offers the confirmation again; after the refusal the sentence of a refusal on the device                                                                                                                       |
| PW-HW-003  | A             | receive on a new account                                                                                                                                     | index 0; page, device and node agree; the notice of RCV-6 goes after the check                                                                                                                                                               |
| PW-HW-004  | A             | pay the shown address while Receive is open and the BitBox02 still holds the check of it, then check the new one                                             | the next address replaces it without a reload, with the line of RCV-4; the result for the replaced address is dropped and the notice of RCV-6 stays; device and node agree on the new one                                                    |
| PW-HW-005  | A             | pay the shown address while the page is closed, then open Receive                                                                                            | the next address                                                                                                                                                                                                                             |
| PW-HW-006  | A             | send an amount, and send all                                                                                                                                 | the device prints recipient, amount and fee; the node mines it; the change is the wallet's                                                                                                                                                   |
| PW-HW-007  | A             | send, and check an address, with another BitBox02 connected                                                                                                  | the sentence of HW-5; nothing signed or shown                                                                                                                                                                                                |
| PW-HW-008  | A             | unplug the device while it signs (needs proof 11)                                                                                                            | the device error; nothing sent; the payment is released                                                                                                                                                                                      |
| PW-HW-009  | A             | remove the account, and remove it while a payment is queued                                                                                                  | removed; refused                                                                                                                                                                                                                             |
| PW-HW-010  | A             | add the same BitBox02 in a second wallet account with its proof                                                                                              | the binding moves; in the first wallet account the account is watch-only again, and a send still open there shows the sentence of `ProofRequired` at "Check the payment" and the sentence of an expired payment where it was prepared before |
| PW-HW-011  | A             | a BitBox02 with a firmware below PLT-2                                                                                                                       | the firmware sentence; nothing registered                                                                                                                                                                                                    |
| PW-HW-012  | A             | pay the shown address of a Trezor account (Trezor Suite stand-in), then check the new one on the device                                                      | the next address replaces it; the stand-in is asked for that index, and the page takes its answer                                                                                                                                            |
| PW-HW-013  | A             | the overview after a payment in and a payment out                                                                                                            | balance and history as the node has them; no Cancel and no Speed up on a payment out or in                                                                                                                                                   |
| PW-HW-014  | A             | the confirmation of a payment: cancel it, confirm it                                                                                                         | nothing signed; submitted with the confirmation; without a prompt where the stack has it off                                                                                                                                                 |
| PW-HW-015  | A             | the same flows with a password session, every send also with an e-mail session                                                                               | the same result; the password session confirms with its passkey, the e-mail session with its password                                                                                                                                        |
| PW-HW-016  | A             | wait at the device until the confirmation has expired, with a passkey and an e-mail session                                                                  | the send asks for the confirmation once more and submits; the e-mail session after wallet-api's refusal; a second confirmation that is declined is offered again and the payment is kept, and "Cancel" releases it                           |
| PW-HW-017  | A             | go offline on the page                                                                                                                                       | the offline sentence of 4.9; no balance, history or address                                                                                                                                                                                  |
| PW-HW-018  | A             | another wallet account watches the same account key and prepares its coins                                                                                   | that account is refused; the holder still sends                                                                                                                                                                                              |
| PW-HW-019  | A             | lock the wallet while the payment waits for the device (needs proof 11)                                                                                      | nothing is sent; the sentence of `sign-check-refused`, no device error; the payment is released                                                                                                                                              |
| PW-HW-020  | A             | refuse the payment on the BitBox02 (needs proof 6)                                                                                                           | the sentence of a refusal on the device; nothing sent; the payment is released                                                                                                                                                               |
| PW-HW-021  | A             | pay the shown address while the event stream is cut; pay the next one and press "Reload data"                                                                | the next address shows after the poll of RCV-4, with its line; "Reload data" brings the one after it at once                                                                                                                                 |
| PW-HW-022  | A             | add a pasted account key of each other script type, and one without an origin, in the wallet list; open it on `/wallet/hardware` and pay its address         | the receive address of index 0, then the next one; page and node agree; none of them offers the confirmation with the BitBox02 or a send, and a key that cannot be a device account reads the notice of RCV-6 for it                         |
| PW-HW-023  | A             | the node replaces the unconfirmed payment to the shown address by one that pays elsewhere                                                                    | the earlier address shows again, without the line of RCV-4                                                                                                                                                                                   |
| PW-HW-024  | A             | open a watch-only account whose missing addresses the cap of the wallet account stops                                                                        | no address and no balance; the sentence of the cap                                                                                                                                                                                           |
| PW-HW-025  | A             | open Receive of an account before the sync service has scanned it                                                                                            | the line of `scanning`, no error; the address shows once it is scanned                                                                                                                                                                       |
| PW-HW-026  | A             | wallet-api answers an address, a payment or a proof message that is not the wallet's                                                                         | refused by RCV-3, PKG-3 and PKG-8; nothing is shown or signed. Not automatable in the harness, which runs the real wallet-api: unit tests (6.7)                                                                                              |
| PW-HW-027  | A, B, C       | the BitBox02 shows another address than the page                                                                                                             | the difference sentence of RCV-5. Not automatable in the harness, whose simulator derives the true address: unit tests (6.7)                                                                                                                 |
| PW-HW-028  | A             | add a BitBox02 whose account the node paid before, at more than 20 receive addresses and one out of order                                                    | balance and history as the node has them; the receive address is the one after the highest used index                                                                                                                                        |
| PW-HW-029  | A             | reload while the BitBox02 holds the request (needs proof 11), then send again                                                                                | the new payment is prepared, signed and mined; the earlier one is released                                                                                                                                                                   |
| PW-HW-030  | A             | go offline while the BitBox02 holds the request (needs proof 11), then go online and send again                                                              | the offline sentence; nothing is sent; the new payment is mined                                                                                                                                                                              |
| PW-HW-031  | A             | the sync service cannot read an address of the account                                                                                                       | the line of `sync-error`, no error. Missing until the harness can make the sync service fail on an address (6.7)                                                                                                                             |
| PW-HW-032  | A             | check the address of a Ledger account at a later index on the device                                                                                         | the page takes the Ledger's answer for that index. Missing until the harness has a Ledger emulator (6.7)                                                                                                                                     |
| PW-HW-033  | A             | lock the wallet, and go offline, while the second confirmation is open (an e-mail session, whose password prompt stays open)                                 | nothing is sent; the next send prepares anew and is mined                                                                                                                                                                                    |
| PW-MS-001  | C             | set up with three BitBox02 in an account without a key set                                                                                                   | every device printed the same three keys; bound; the sheet is shown                                                                                                                                                                          |
| PW-MS-002  | B             | set up with two BitBox02 and the wallet                                                                                                                      | both devices printed the same three keys, one of them the account key derived from the wallet's recovery words; bound by the wallet key without a device prompt                                                                              |
| PW-MS-003  | B, C          | connect the same BitBox02 twice in a setup                                                                                                                   | the sentence of MS-2                                                                                                                                                                                                                         |
| PW-MS-004  | C             | take over a wallet that the node watched and that was paid before                                                                                            | the same addresses, balance and history as the node; nothing moved                                                                                                                                                                           |
| PW-MS-005  | B             | take over a descriptor that holds the wallet key                                                                                                             | bound at once                                                                                                                                                                                                                                |
| PW-MS-006  | B, C          | take over with every form of KEY-5, every refusal of it, and KEY-6                                                                                           | accepted; the two sentences of KEY-5; the sentence of KEY-6                                                                                                                                                                                  |
| PW-MS-007  | C             | take over with a BitBox02 that is not in the set                                                                                                             | the sentence of MS-6; the key set stays unbound                                                                                                                                                                                              |
| PW-MS-008  | B, C          | receive on a new wallet and check on each BitBox02                                                                                                           | index 0; page, each device and node agree                                                                                                                                                                                                    |
| PW-MS-009  | B, C          | pay the shown address while Receive is open, three times, the first time while a BitBox02 still holds the check of it, and check the last                    | each payment brings the next address without a reload; the result for the replaced address is dropped and the notice of RCV-6 stays; device and node agree on the last one                                                                   |
| PW-MS-010  | B, C          | pay an address beyond the receive index from the node                                                                                                        | the receive address is the one after the highest used index                                                                                                                                                                                  |
| PW-MS-011  | C             | send with each of the three pairs of BitBox02, and send all                                                                                                  | each device prints recipient, amount and fee; the node mines it; send all leaves no change output                                                                                                                                            |
| PW-MS-012  | B             | send with the wallet and a BitBox02, and with both BitBox02                                                                                                  | one device prompt, and two; the node mines both                                                                                                                                                                                              |
| PW-MS-013  | B, C          | sign twice with the same BitBox02                                                                                                                            | the sentence of MS-14; one signature counted                                                                                                                                                                                                 |
| PW-MS-014  | B, C          | sign, and check an address, with a BitBox02 that is not in the set                                                                                           | the sentence of MS-6; nothing signed or shown                                                                                                                                                                                                |
| PW-MS-015  | B, C          | reload after the first signature                                                                                                                             | the prepared payment is offered with Discard; a new payment signs and is mined                                                                                                                                                               |
| PW-MS-016  | B, C          | let a prepared payment expire                                                                                                                                | the sentence of `prepare-expired`; the coins are free again                                                                                                                                                                                  |
| PW-MS-017  | B, C          | two payments one after the other                                                                                                                             | the second uses another change address than the first                                                                                                                                                                                        |
| PW-MS-018  | B, C          | send while a payment of the account is queued                                                                                                                | the notice of the queued payment; nothing prepared                                                                                                                                                                                           |
| PW-MS-019  | B, C          | the confirmation of a payment: cancel it, confirm it                                                                                                         | nothing signed; submitted with the confirmation; without a prompt where the stack has it off                                                                                                                                                 |
| PW-MS-020  | B, C          | the same flows with a password session and an e-mail session                                                                                                 | the same result; the password session confirms with its passkey, the e-mail session with its password                                                                                                                                        |
| PW-MS-021  | B, C          | add a bound key set in a second wallet account with one proof, then two                                                                                      | refused with one; with two it moves and the first account no longer lists it                                                                                                                                                                 |
| PW-MS-022  | B, C          | another account stores the key set without a proof and prepares                                                                                              | that account is refused; the holder still binds the key set, in a setup and in a take-over, and sends                                                                                                                                        |
| PW-MS-023  | B, C          | remove the wallet, and remove it while a payment is prepared                                                                                                 | removed; refused                                                                                                                                                                                                                             |
| PW-MS-024  | B             | spend the wallet's coins with the node from the sheet and two keys                                                                                           | the node signs and mines without wallet-api                                                                                                                                                                                                  |
| PW-MS-025  | B, C          | wait between the two signatures until the confirmation has expired, with a passkey and an e-mail session                                                     | the send asks for the confirmation once more and submits; the e-mail session after wallet-api's refusal; a second confirmation that is declined is offered again and the payment is kept, and "Cancel" releases it                           |
| PW-MS-026  | B, C          | a sixth key set in one account                                                                                                                               | wallet-api's refusal of MS-8                                                                                                                                                                                                                 |
| PW-MS-027  | B, C          | a BitBox02 with a firmware below PLT-2 in a setup and while signing                                                                                          | the firmware sentence; nothing registered or signed                                                                                                                                                                                          |
| PW-MS-028  | B, C          | a BitBox02 that lost the account is connected for a check                                                                                                    | it registers again with the instruction of MS-3                                                                                                                                                                                              |
| PW-MS-029  | C             | take over a set of two BitBox02 and a key of the node, and send                                                                                              | bound by a BitBox02; the two BitBox02 sign and the node mines it                                                                                                                                                                             |
| PW-MS-030  | B, C          | go offline on the page                                                                                                                                       | the offline sentence of 4.9, or the offline view of the desk where the stack has `walletOfflineView` on                                                                                                                                      |
| PW-MS-031  | B, C          | unplug a BitBox02 while it signs, before and after the first signature (needs proof 11)                                                                      | before: the payment is released; after: the signature stays and another BitBox02 completes                                                                                                                                                   |
| PW-MS-032  | B, C          | the overview after a payment in and a payment out                                                                                                            | balance, history and outgoing payments as the node has them                                                                                                                                                                                  |
| PW-MS-033  | B, C          | remove the wallet after payments and add it in a second wallet account                                                                                       | every address and the whole history show there                                                                                                                                                                                               |
| PW-MS-034  | B, C          | send all from a wallet with more coins than one payment takes                                                                                                | the page offers the highest amount one payment can send; that payment is mined                                                                                                                                                               |
| PW-MS-035  | B, C          | lock the wallet between the two signatures                                                                                                                   | no further key signs; when the wallet is open again the payment is offered with Discard                                                                                                                                                      |
| PW-MS-036  | B, C          | leave a take-over before its proof, and a setup of C by unplugging the last BitBox02 while it holds the proof request (needs proof 11); then open the wallet | balance, history and receive address; no send; the proof of MS-19 binds it                                                                                                                                                                   |
| PW-MS-037  | B, C          | refuse the first, and the second, signature on the BitBox02 (needs proof 6)                                                                                  | the sentence of a refusal on the device; first: the payment is released; second: the first signature stays and another BitBox02 can sign                                                                                                     |
| PW-MS-038  | B, C          | refuse the registration of MS-3 on a BitBox02 (needs proof 6)                                                                                                | the sentence of a refusal on the device; the setup does not end; the BitBox02 can be connected again                                                                                                                                         |
| PW-MS-039  | C             | refuse the proof on the BitBox02 at the end of a setup (needs proof 6)                                                                                       | the sentence of a refusal on the device; the key set stays unbound and offers the proof again (MS-19)                                                                                                                                        |
| PW-MS-040  | B, C          | pay the shown address while the event stream is cut; pay the next one and press "Reload data"                                                                | the next address shows after the poll of RCV-4, with its line; "Reload data" brings the one after it at once                                                                                                                                 |
| PW-MS-041  | B, C          | the node replaces the unconfirmed payment to the shown address by one that pays elsewhere                                                                    | the earlier address shows again, without the line of RCV-4                                                                                                                                                                                   |
| PW-MS-042  | B, C          | lock the wallet while a BitBox02 holds the request, before and after the first signature (needs proof 11)                                                    | the sentence of `sign-check-refused`, no device error; before: the payment is released; after: the late answer is dropped and the payment is offered with Discard when the wallet is open again                                              |
| PW-MS-043  | C             | move a bound key set and wait before the second proof until the challenge has expired                                                                        | the page asks for a new challenge, both keys sign again, and the key set moves                                                                                                                                                               |
| PW-MS-044  | C             | start the proof of a take-over six times and leave it each time while the BitBox02 holds the request (needs proof 11)                                        | the sixth shows the rate-limit sentence; nothing is bound                                                                                                                                                                                    |
| PW-MS-045  | B, C          | open Receive of a wallet before the sync service has scanned it                                                                                              | the line of `scanning`, no error; the address shows once it is scanned                                                                                                                                                                       |
| PW-MS-046  | B, C          | wallet-api answers an address, a payment, a key set or a proof message that is not the wallet's                                                              | refused by RCV-3 and PKG-2 to PKG-4; nothing is shown or signed. Not automatable in the harness, which runs the real wallet-api: unit tests (6.7)                                                                                            |
| PW-MS-047  | B, C          | send right after a payment in, and after a payment out whose change is unconfirmed                                                                           | the form offers the amount wallet-api names as spendable; with none confirmed the sentence of MS-11; after a block the amount is offered                                                                                                     |
| PW-MS-048  | B, C          | go offline between the two signatures, then go online                                                                                                        | the offline sentence, or the offline view of the desk where the stack has `walletOfflineView` on; back online the payment is offered with Discard                                                                                            |
| PW-MS-049  | B, C          | the sync service cannot read an address of the wallet                                                                                                        | the line of `sync-error`, no error. Missing until the harness can make the sync service fail on an address (6.7)                                                                                                                             |
| PW-MS-050  | B, C          | register the account on a BitBox02 that already stores its limit of multisig accounts                                                                        | the device error; the setup does not end. Missing: no case fills a simulator up to the limit (6.7)                                                                                                                                           |
| PW-MS-051  | B, C          | lock the wallet, and go offline, while the second confirmation is open (an e-mail session, whose password prompt stays open)                                 | nothing is sent; the payment is offered with Discard                                                                                                                                                                                         |
| PW-OFF-012 | A             | `walletManagement` of wallet-api off                                                                                                                         | the sentence of SWI-3; the page offers no device and sends no request to the wallet routes                                                                                                                                                   |
| PW-OFF-013 | A             | `hardwareWallets` of wallet-api off                                                                                                                          | add, overview, receive and remove as with it on; no proof and no send                                                                                                                                                                        |
| PW-OFF-014 | A             | wallet-api answers no `receive` or no `device` (SWI-2)                                                                                                       | today's page for that function; no error and no request to a route that 5.1 adds                                                                                                                                                             |
| PW-OFF-015 | B, C          | `ultra` of wallet-api off, or its account view answers 404 or no `ownKeys`                                                                                   | the page offers no own-key configuration, shows no error and sends no request to a route that 5.1 adds                                                                                                                                       |

In PW-MS-024 the two keys are the wallet key, derived from the exported recovery words, and the key of the simulator's
published test seed.

### 6.5 Live checks

The live check of a deployed environment (`e2e-stack/playwright.environments.config.ts`, `docs/test-environments.md`)
checks the DFX Web Wallet with the run's one wallet (fixture `runWallet`) in the area Wallet of
`e2e-stack/live-topics.json`. It has a tile for each of the two pages (section 2), and its inventory lists connecting a
hardware wallet and activating DFX Ultra as gaps.

- **The two existing tiles** stay and follow their pages. The pull request of step 4 keeps "Hardware wallets page offers
  the devices" true for the changed page: where wallet-api does not report `walletManagement`, the tile checks the
  sentence of SWI-3 and that no device is offered and is then skipped with that reason. For a wallet without a device
  account the page sends no request that the dev list does not allow today; it adds the read of the config and the event
  stream. The pull request of step 7 changes "DFX Ultra explains its setups", which counts the setups the page offers,
  with the configurations it adds.
- **A new tile**, `shared/wallet-own-keys.spec.ts`, in the new group `Wallet / Own keys`, with the label "A multisig
  wallet is added and removed". It takes `runWallet`, starts and ends at the desk and moves by clicks only: Settings,
  Security, DFX Ultra. It is skipped with its reason where the app switch `ultra` is off (`featureSwitch()`). Where
  wallet-api's `features` do not report `ultra` (`walletApiFeature`) or the account view the page loads answers no
  `ownKeys`, it checks what PW-OFF-015 expects and is then skipped with that reason. Where the view answers `ownKeys`,
  it reads the wallet key from the take-over view, builds a descriptor from it and two public test keys with different
  fingerprints kept in the repository, takes it over (bound by the wallet key, no device), checks that the receive
  address is the address of index 0, for which it waits, with or without the line of `scanning` before it, and it fails,
  naming the scan, where the address does not come within the time of the test, opens the wallet sheet and removes the
  wallet again in every outcome: what a test changes it changes back in the same test. The address it compares with
  comes from `e2e-stack/specs/fixtures/multisig-address.ts`, a module of its own that derives the address of a
  descriptor with built-in packages only, as `evm-signer.ts` does, has its unit spec against the vectors of 6.2 and
  joins `ALLOWED_LOCAL_MODULES` in the same pull request.
- **What a run stores.** While the test runs, the run's wallet holds one key set at wallet-api. After it nothing of the
  key set stays: the removal deletes the registration with its binding and its addresses (POP-6, API-10), and the
  challenge is used up. The two test keys are public keys whose private keys nobody holds; the test pays nothing and
  publishes no address.
- **Its requests.** The page of step 7 sends `POST /v1/wallet/ultra/Bitcoin/account` when it opens (SWI-2), and the new
  tile adds `POST /v1/wallet/ultra/Bitcoin/descriptor/challenge`, `POST /v1/wallet/ultra/Bitcoin/descriptor` and
  `POST /v1/wallet/ultra/Bitcoin/descriptor/delete`. By its method each counts as a write of the dev list, also the
  first, which only reads, and a new write there is a decision of the owner (`docs/test-environments.md`, "The passkey
  wallet on dev"). The first is needed with the page of step 7 itself: where the app switch and wallet-api's `ultra` are
  on (SWI-2), the existing tile makes the page send it. The pull request of step 7 therefore enters it, with that
  decision, so a later change of a switch needs no second line. The pull request of step 8 brings the new tile only with
  the decision for the other three. Each of the two enters its requests with their exact paths in the dev list of
  `e2e-stack/allowed-requests.json` and in the pinned set of `e2e-stack/specs/test-environments.unit.spec.ts` and adds
  them to the table of writes of `docs/test-environments.md`; step 8 also adds the tile to the inventory there. The line
  of the new file in `e2e-stack/test-environments.json` starts as every line does; switching it on for the development
  environment is a change of its own, ordered by the owner. The list of stg takes reads only, and
  the list of prd takes besides reads only the sign-in of the dedicated test customer (`POST /v1/auth/signIn`), so the
  file stays off on both.

No live check connects a device, and none pays, so a binding with a device and sending have no tile in any configuration
(the binding by the wallet key is what the new tile checks), and connecting a hardware wallet stays a gap of the
inventory. Configuration A has no tile of its own either: its receive address on `/wallet/hardware` could be checked
with a public test key, but adding an account key is a write the dev list keeps blocked (`docs/test-environments.md`,
"The DFX Web Wallet on dev"), and the delete of a wallet carries its id inside the path, which the list cannot name
exactly.

### 6.6 Response times

- Every route of 5.1 is measured at a volume like production's and has its row in wallet-api's list of response times; a
  request over the maximum of its row (500 ms by default) is a defect there and is repaired. The measurement of
  `combine` gives the bound of API-9.
- `/wallet/hardware` and `/wallet/ultra` are measured as `docs/response-time-rule.md` says; a figure over the maximum of
  the page is entered in `docs/response-time-inventory.md`.
- The request `/wallet/hardware` waits for is the wallet list, and the one `/wallet/ultra` waits for is the Ultra
  account view; each answers within the maximum of its endpoint and starts as soon as the tab holds the config that
  reports its feature. An opened account of `/wallet/hardware` waits for its account view (HW-2), which starts with the
  click; a reload of an open account asks the list and that view side by side. Where a page has to wait for the config
  first, that order is measured and entered in `docs/response-time-inventory.md`.
- Every request the app adds to what it sends (the challenge and proof calls, `prepare` of a multisig payment and with
  `importId`, `combine`, both removals and the cancel) is held to the maximum of its endpoint end to end at front-api.
  The pull requests of steps 4 and 7 measure each one at a volume like production's and enter it in
  `docs/response-time-inventory.md`, with its figures or, where only a held heavy run delivers them, under "Not measured
  while the heavy runs are held" (CONTRIBUTING.md, "Every page and every API call within its maximum response time").
- Two requests of these flows were recorded as violations of wallet-api's rule before 2026-12-30 (section 2): the account
  view of the Bitcoin routes (`POST account`), whose figures are within its maximum, and `submit` of the Ultra routes
  with many inputs, whose PSBT library validates the public keys of every input again and again. No `submit` waits for
  the broadcast. Where they are over the maximum of their endpoint, the pull requests of steps 4 and 7 enter them in
  `docs/response-time-inventory.md` under "Known violations", with the figures wallet-api publishes, their source and
  their cause, and under "Not measured while the heavy runs are held" where none is published. `combine` goes through the
  same library calls and is not measured yet at wallet-api.
- A prompt on a device is no request and has no bound.

### 6.7 What the tests do not prove

- A USB cable, the WebHID implementation of a browser and a hardware BitBox02: the simulator has none of them.
- A firmware other than the pinned simulators: a release newer than the lowest supported version is proven only once its
  simulator is pinned (6.3).
- The time a person takes at a device: the simulator answers at once, so only PW-HW-016, PW-HW-021, PW-HW-033,
  PW-MS-016, PW-MS-025, PW-MS-040, PW-MS-043 and PW-MS-051 let time pass.
- A lock or an offline browser while the passkey prompt of the second confirmation is open: PW-HW-033 and PW-MS-051 hold
  that prompt open with an e-mail session only, so for a passkey confirmation the unit tests of PKG-5 and PKG-8 prove
  it.
- A refusal typed on the device (of a signature, of the registration of MS-3, of the proof): the simulator confirms
  every prompt. This is an open gap that the unit tests of 6.2 do not close: proof 6 of section 8.2 has to close it. The
  scenarios PW-HW-020 and PW-MS-037 to 039 and the refusal of PW-HW-002 wait for it, and the functions that show such a
  refusal count as done only with them.
- A request that waits at a BitBox02 when the device is unplugged or the page gives the signer up: neither library of
  the maker ends such a request by itself. Proof 11 of section 8.2 has shown with `@bitboxswiss/bitbox-api` that a page
  can give it up and connect the same device again, which the signer of PKG-3 builds on. The functions covered by
  PW-HW-002, PW-HW-008, PW-HW-019, PW-HW-029, PW-HW-030, PW-MS-031, PW-MS-036, PW-MS-042 and PW-MS-044 count as done
  only with these cases.
  A hardware BitBox02 that still shows the prompt of a request the page gave up is not proven by it: the simulator has
  confirmed by then.
- A position of the switches and signals that no stack of a run has: a case proves the position of its stack (6.1). That
  concerns PW-OFF-012 to 015, the result without a prompt of PW-HW-014 and PW-MS-019, RCV-4 without live updates and the
  two results of PW-MS-030 and of PW-MS-048; the unit tests of the app and the packages and wallet-api's own tests prove
  such a position.
- The steps of the live tile where the wallet-api of a run answers no `ownKeys`: the tile then proves that position only
  (6.5); PW-MS-005 proves the same steps in the harness.
- Two BitBox02 plugged in at once: the fixture gives the page one device at a time, as MS-2 asks of the user.
- The display of a Ledger: the receive address of a Ledger account is proven as that of every `xpub` wallet (PW-HW-012,
  PW-HW-022). Its check on the Ledger at a later index has no case (PW-HW-032), the gap `docs/test-architecture.md`
  declares for a Ledger, and counts as done only with a device emulator.
- A wallet-api that answers wrongly on purpose (another address, payment, key set or proof message): the harness runs
  the real wallet-api, so the refusals of RCV-3, PKG-2 to PKG-4 and PKG-8 are proven by unit tests only (PW-HW-026,
  PW-MS-046). The same holds for a BitBox02 that shows another address than the page (RCV-5, PW-HW-027): the simulator
  derives the true one. A value of `receiveMissing` the app does not know, or none, is proven by unit tests only as
  well.
- A payment that arrives on a deployed environment: the live checks cannot pay, so the change of the receive address
  after a payment is proven in the harness only.
- The time the scan of a new key set takes on a deployed environment: the live tile waits for it within the time of its
  test, and its first runs measure it.
- The receive address of a device account on a deployed environment: configuration A has no live tile (6.5).
- Another maker's device in a taken-over set, and a coordinator other than Bitcoin Core for PW-MS-024.
- The limit of multisig accounts a BitBox02 stores (MS-3): no case fills a simulator up to it (PW-MS-050), so that this
  refusal shows as the device error is proven by the unit tests of PKG-3 only and counts as done only with a case.
- The line of `sync-error` (RCV-3): no case makes the sync service fail on an address (PW-HW-031, PW-MS-049);
  wallet-api's own tests and the unit tests of 6.2 prove it, and it counts as done only with a case.

## 7. Delivery

Each pull request is mergeable and deployable alone, behind the switches of 4.1. Between the app and wallet-api the
order is free: the app offers a function only where wallet-api signals it (SWI-2), and wallet-api changes what an
existing route does only where 5.1 names it. An app step needs the published packages of the step before it and names
them as `Requires` in its pull request text.

| Step | Repository          | Content                                                                                                                            | Scenarios it makes runnable                 |
| ---- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 1    | DFXswiss/app        | a result for every proof of 8.2 in the harness of 6.3                                                                              | the BitBox02 on today's page                |
| 2    | DFXswiss/wallet-api | API-2, API-4 to API-7, API-11 to API-15 for a device account                                                                       |                                             |
| 3    | DFXswiss/packages   | PKG-3 for the single-key signer, PKG-8 to PKG-10, their client types of PKG-6                                                      |                                             |
| 4    | DFXswiss/app        | APP-1 and, for that page, APP-3 to APP-7; the entries of PLT-4 and SWI-2; the existing live tile (6.5)                             | PW-HW-001 to 030 and 033, PW-OFF-012 to 014 |
| 5    | DFXswiss/wallet-api | API-1, API-3, API-5, API-7 to API-11 and API-13 to API-15 for a key set; the entry of KEY-3                                        |                                             |
| 6    | DFXswiss/packages   | PKG-1 to PKG-6 and PKG-9 for a key set; the entry of KEY-3 with its vectors                                                        |                                             |
| 7    | DFXswiss/app        | APP-2 to APP-7: C first, then B; the entries of KEY-3 and SWI-2; the existing live tile and the account view on the dev list (6.5) | PW-MS-001 to 048 and 051, PW-OFF-015        |
| 8    | DFXswiss/app        | the live tile of 6.5                                                                                                               |                                             |

Switching a feature on in an environment is no part of the delivery: it is a pull request of its own that changes only
its switch lines, on a person's order. The rows that 6.4 marks "Missing" stay open after steps 4 and 7 (6.7).

## 8. Decisions and proofs

### 8.1 Decisions of this specification

1. B and C are configurations of `/wallet/ultra` behind `ultra`; A stays on `/wallet/hardware`. No switch is added;
   wallet-api signals each new function with a field of an answer (SWI-2, API-13).
2. The wallet key of B comes from the seed (KEY-2), not from the passkey's PRF output.
3. A registration that can spend needs a proof by a key over a message of one fixed form; a bound key set moves only
   with two; a proof gives the ownership of the addresses (4.4).
4. The receive address is the first after the highest used index, named by wallet-api, derived again by
   `@dfx.swiss/wallet` and checked on the BitBox02 on request (4.5).
5. Signatures of a payment live in the tab until it is submitted; a prepared multisig payment lives 60 minutes, and a
   confirmation that expired meanwhile is asked once more before the submit (MS-15, MS-16).
6. Every BitBox02 of a set registers the account before a setup ends, under a name made from the checksum (MS-3). In B
   the third key is checked against the recovery words outside the app.
7. Two keys with one fingerprint are refused (KEY-6).
8. Multisig, and sending from a device account, are for the BitBox02 only (section 1).
9. The wallet sheet is shown and explained, and saving it does not block (KEY-7).
10. The lowest supported firmware is 9.29.0 (PLT-2).
11. The offline view is not extended to these wallets: its display cache gets no entry of their own and keeps only what
    the desk shows, in whose total and history their coins and payments count (4.9).

Three things need the owner's decision before the pull request that brings them: the new frozen derivation (KEY-3), the
entry of the pairing store in the list of places on the device (PLT-4) and the requests the live check adds to the dev
list (6.5), the account view with step 7 and the writes of the new tile with step 8.

### 8.2 Proofs before anything is built on them

**Every proof but proof 6 has passed, proofs 2 to 5 and 7 to 11 with `@bitboxswiss/bitbox-api` 0.4.0.** Proof 6 cannot
be shown with the published simulator, so nothing of steps 2 to 8 may rest on a refusal at the device, nor on a hold
longer than proof 9 shows. **Proof 11 has failed on `bitbox-api` 0.13.0**, the library of the signer at the time of
the proofs. `BitBox02Signer` of `/wallet/hardware` now uses `@bitboxswiss/bitbox-api` 0.4.0, the maker's successor
package, and only the BitBox02 sign-in of the main app still uses `bitbox-api` 0.13.0. The signers of PKG-3 (steps 3 and
6 of section 7) have to be built on the successor too. That version pins `bitcoinjs-lib` 7.0.1, which has a published
advisory; the app overrides it with its own `bitcoinjs-lib` (`e2e-stack/README.md`, "BitBox02 simulators").

Results of the test run `tr-bced037fd92b` of commit `5bcf4d2f` (2026-12-29, an arm64 test VM with 8 cores, the
simulators under emulation; 41 cases passed, none failed, 3 are `test.fixme`):

- **Proof 1: passed, on `bitbox-api` 0.13.0,** because the product page used it at the time of this run; it now uses
  `@bitboxswiss/bitbox-api` 0.4.0, on which this result has not been repeated yet. `/wallet/hardware` paired with a
  simulator of 9.29.0, whose only screen was the pairing code, and sent wallet-api the account key of the published test
  seed with its origin `[4c00739d/84'/1'/0']`. So 9.29.0 accepts the order of that library, which sends the unlock
  before the pairing, although the maker's Go library sends it after the pairing from 9.28.0 on. The simulator is
  unlocked since its seeding, so this does not show that a locked device asks for its password in that order; that needs
  a hardware BitBox02.
- **Proof 2: passed.** Fingerprints `4c00739d`, `5d633474`, `54f8257b` and `5560a7be` on firmware 9.29.0, and `4c00739d`
  again on the instance of 9.27.1, which has the published seed too. The firmware's setup of a new wallet gives each
  instance its own seed.
- **Proof 3: passed.** The device showed the coin, the address of the key and the whole message, below `m/84'` and below
  `m/48'`; there it adds "External service key" to the coin. Both signatures belong to the key derived from the account
  key.
- **Proof 4: passed.** Two devices registered the account and signed its payment of 1,234,567 sats; Bitcoin Core
  accepted and mined it (`e4507076bb7e95bbcf24fd2f9db341d5bd16647e3aa7c021d789aedb2d261cc4` on regtest). Each showed
  "2-of-3" with the name of the account, the recipient with the amount, and the total with the fee of 945 sats; no
  screen named the change output.
- **Proof 5: passed.** The run of the device cases was green, each within its limit of 180 seconds: the case of proof 9
  with its hold of 70 seconds took 1.3 minutes, that of proof 4 7.1 seconds, that of proof 10 5.2 seconds and each other
  one less than 4 seconds.
- **Proof 6: not possible with the published simulator.** The program of 9.29.0 takes one option, `--port`, and imports
  no function that reads the standard input. It imports `getenv`, but no text in it names a setting for prompts; it
  confirms every prompt. What is left is a simulator built from the maker's source at the pinned release with a prompt
  that refuses, pinned by SHA-256. Until then the refusal on the device is unproven, and the functions that wait for it
  (6.7) do not count as done.
- **Proof 7: passed on mainnet and on regtest.** The device showed "2-of-3", the name of the account, its script type
  and path and the three keys, each equal to the key of the descriptor, and no screen for reading the key.
- **Proof 8: passed.** The device answered that the key set is not registered before, and that it is registered after, a
  registration in the reverse order under another name.
- **Proof 9: passed for the planned one-minute lifetime (API-15).** The device answered a request the relay had held for
  70 seconds, and showed its message only then. A confirmation lives five minutes on these stacks until API-15 is set
  so; a hold of that length is not shown.
- **Proof 10: passed.** Two receive addresses and one change address on the display equal those Bitcoin Core derives.
- **Proof 11: passed,** after the unplug and after the page's own close, both for a request that had not reached the
  device and for one it had begun, whose message was on the display. The close callback fired once, the next connection
  paired and answered, and the request given up showed nothing more. **Record of the session reset:** the library sends
  none (`0x03`) on the new connection, only its question for the device (`0x69`) and five requests with the opcode
  `0x00`; the maker's Go library sends one from 9.28.0 on, and the device answered without it. The library never ends a
  request it gave up: the call stays pending, so the signer of PKG-3 has to end it.

Results on `bitbox-api` 0.13.0:

- **Proof 11: failed.** In the run `tr-c45e781c72de` of commit `f12e7cf0` (2026-12-29, the same kind of machine) the
  cases with the unplugged device passed and the two in which the page closes the connection failed. The case "limit of
  bitbox-api 0.13.0" of `e2e-stack/specs/bitbox02-simulator.spec.ts` showed why in the run `tr-bced037fd92b`: while a
  request of the same connection is pending, `close` throws "recursive use of an object detected which would lead to
  unsafe aliasing in rust", the close callback does not fire, the device stays open, and the next connection is refused.
  The case is no proof 11, and it turns red once that library can close.
- **Proofs 2 to 4 and 7 to 10: passed** in the run `tr-c45e781c72de`, proof 9 with the same hold. Proof 5 did not pass
  there, because the two cases of proof 11 were red; every case ended within its limit.

Step 1 of section 7 proves each of these in the harness, with `@bitboxswiss/bitbox-api` on a page of the harness where
the product has no code for it yet. Proof 1 is the first BitBox02 case of `e2e-stack/specs/hardware-wallet.spec.ts`; the
others are the cases of `e2e-stack/specs/bitbox02-simulator.spec.ts` that carry their numbers, and proof 5 is a green
run of both on the arm64 machine that makes the row of `e2e/wallet connections` (`CONTRIBUTING.md`, "Heavy tests and
response times"): the test VM of `scripts/test-runs/start.js`. Where one fails, the work stops there and the finding
goes to the owner with the alternatives; nothing is built on an assumption.

| #   | Proof                                                                                                                                  | Passed when                                                                                                                                                                                                                                                                                                                             |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The `navigator.hid` fixture and the relay connect the page's BitBox02 library to a simulator                                           | the product's `/wallet/hardware` pairs and reads the account key of a simulator                                                                                                                                                                                                                                                         |
| 2   | Three simulator instances hold three different seeds                                                                                   | their master fingerprints differ                                                                                                                                                                                                                                                                                                        |
| 3   | The firmware shows the message of POP-2 and signs it with the keys of POP-3, below `m/84'` and `m/48'`                                 | the simulator printed the message, and a verification against the key derived from the account key accepts both signatures                                                                                                                                                                                                              |
| 4   | The firmware registers the account of KEY-4, signs its payment on regtest and takes its change as the wallet's own                     | Bitcoin Core accepts a payment signed by two instances, and each instance printed the recipient, the amount and the fee and no screen for the change output                                                                                                                                                                             |
| 5   | The amd64 simulator runs under emulation on the arm64 runner within the time of a case                                                 | a full run of the device cases ends green there                                                                                                                                                                                                                                                                                         |
| 6   | The harness can make a simulator refuse a prompt                                                                                       | a case sees the refusal of the device on the page                                                                                                                                                                                                                                                                                       |
| 7   | A registration shows the threshold and the three keys, and the simulator prints them; reading the account key of KEY-1 shows no prompt | the printed keys equal the three keys of the wallet sheet, character for character, and the simulator printed no screen for reading the key, on mainnet and on regtest                                                                                                                                                                  |
| 8   | A BitBox02 holds an account that another coordinator registered, whatever its key order and its name                                   | the device answers that the key set is registered after a registration in another order under another name                                                                                                                                                                                                                              |
| 9   | The relay holds the reports of a request back and passes them on later                                                                 | the library and the firmware complete a request that was held for longer than the confirmation lifetime of the harness                                                                                                                                                                                                                  |
| 10  | The firmware shows an address of the registered account of KEY-4 on regtest                                                            | the simulator prints the address, and it equals the one Bitcoin Core derives from the descriptor                                                                                                                                                                                                                                        |
| 11  | A page can give up a request that waits at the device, after the relay unplugs the instance and by closing the connection itself       | the close callback of the library fires on the unplug and after the page's own close, a later connection of the page to the same instance pairs and answers in both cases, and the request that was given up changes nothing afterwards; the proof records whether the library sends the firmware's session reset on the new connection |
