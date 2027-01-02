# Multisig wallets of own keys

`/wallet/ultra` holds the 2-of-3 multisig wallets of the user's own keys, the **key sets**: three BitBox02
(configuration C), or two BitBox02 and the key of the DFX Web Wallet's own seed, the **wallet key** (configuration B).
IDs without a file (SWI, PLT, KEY, POP, RCV, API, PKG) are items of `docs/own-key-wallets.md`, which specifies the rules
and what is still to build. Every step is a view of `/wallet/ultra`; no route is added. The page asks for one BitBox02 at
a time, because the maker's library opens the first device the browser lists.

## When the page offers what

The feature switch `ultra` turns the page on; while it is off the route answers 404 and the settings show no entry. The
page always explains the 2-of-3 multisig and offers its two setups with a key of DFX, for which it reads no key and
registers nothing. Its own-key wallets follow wallet-api:

| wallet-api answers                                                                                          | The page                                                                                         |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| no config yet, no config at all, or `ultra` not `true` in `features`                                        | the two setups with a key of DFX only; no request to an Ultra route                              |
| `ultra`                                                                                                     | asks for the Ultra account view (`POST /v1/wallet/ultra/:blockchain/account`), and nothing else  |
| the account view without `ownKeys`, its 404 `DescriptorNotRegistered`, or any other failure of a first load | the two setups with a key of DFX only, without an error and without a request to a further route |
| the account view with `ownKeys: true`                                                                       | also the setups under "Your own keys only" (MS-1) and the list of the key sets of the account    |

An account view without `ownKeys`, a 404 and the refusal `WalletFeatureDisabled` are answers: the page does not ask again
until it is opened anew. Any other failure of a first load says nothing about what wallet-api has; the page repeats the
read by itself and also asks with the next live update, and a later failure keeps the data shown, marked as older.

Every newer answer counts for the views that are open as well:

- An answer that offers the own-key wallets no more, or a config without `ultra`, returns the page to its introduction.
- A key set the account no longer lists returns it there too, where the remaining ones are listed.
- A key set that is no longer bound leaves its send form for its overview, which offers the proof (MS-19). A payment
  prepared in between is refused before any key signs.
- The upper bound of the send form is the `spendable` of the newest answer.
- A payment that is being sent, or whose outcome is still to be seen, keeps its view (MS-15). That is no permission to go
  on signing: where the own-key wallets are offered no more, the key set is no longer listed or no longer bound, a
  payment that is not submitted ends, its BitBox02 is closed, and the page says so. A submit that has started keeps its
  view and its outcome.
- A payment whose submit failed counts as sent as soon as its key set lists it as on its way or in the history.
- The status below a sent payment is the one the key set lists for its transaction, and "Waiting for confirmation" until
  it lists one. For a key set that is not listed any more no status shows.
- A key set for which an answer names other keys than this tab knows of it is not shown, is asked nothing and sends
  nothing; the page says so. The tab knows the descriptor it registered, else that of the first answer of the session.
- A key set another device has bound meanwhile needs no proof here: a setup goes on to its wallet sheet, a take-over opens
  the wallet.
- A setup whose key set the account no longer lists after "Done" returns to the page.

The own-key views follow the live updates of the open session. They have no manual reload: wallet-api has no call that
compares a key set with the node anew, so a control could only read the stored state again (APP-2, open). A wallet whose
first load failed shows its sentence with "Try again", which repeats that failed read, as the other pages of the wallet
do; the next live update loads it too. No view asks for news by a timer:
the end of a first scan reaches Receive as an event of wallet-api (RCV-4). Two timers stand in these views. One waits for
the end of a lifetime wallet-api named, of a prepared payment (MS-9, MS-16) or of a proof request (MS-6). The other
repeats a read of the account view that failed, after a live update or after the end of a prepared payment, and stops
with the first answer. Without internet they show "Your own-key wallets are not available offline."; while the switch `walletOfflineView` is on, the offline view of
the desk takes the place of the page.

What follows the live updates, and how (CONTRIBUTING.md, "Hard rule: events, not polling"):

- The account view is read again on each live version. A read of a change that fails is repeated by itself after 1 s,
  2 s, 4 s and so on up to 30 s, until one answers, the session ends, the internet is lost or the page closes; the news
  of a change never waits for the next change. The read after the end of a prepared payment (MS-16) follows the same
  rule. An answer that wallet-api has no such wallets is not repeated. Of answers that overtake each other the newest account stays, also when
  a read asked after it failed.
- The send reads the display currency, wallet-api's fees, the prices of one bitcoin and the value of the typed amount
  again on each live version while its form shows. A payment that is prepared is left alone: under its review nothing of
  these is read or changed, and the versions that passed are read once the form shows again.
- While the event stream is down the views live on the safety load of every 60 s. A change of the account view that this
  load finds is logged in the browser console as a defect of the event path
  ("Wallet live updates: the safety poll found a change that no event reported. This is a defect of the event path:",
  with the name of the data, never its content). The times wallet-api last compared a key set with the chain are no
  such change.

wallet-api sends no event when a payment of a key set is prepared or released, when a key set is added, bound, moved or
removed, or when its first scan ends without a change of an address. What another tab or device did of these shows with
the next answer: after another event of the account, or when the page is shown again or the internet is back.

## Set up and take over

- **MS-1 Choose.** The page offers "Two BitBox02 and this wallet" (B), "Three BitBox02" (C) and "Add an existing
  multisig wallet".
- **MS-2 New wallet: read the keys.** The user connects the BitBox02 one after the other; the page reads the master
  fingerprint and the key of KEY-1 of each and lists them. B takes two and adds the wallet key, C takes three. A
  BitBox02 that is in the list reads "This BitBox02 is already part of the wallet. Unplug it and connect another one." In
  B one that holds the recovery words of this wallet, whichever is read first, reads "Two keys of this wallet belong to
  the same device." and is not taken into the list.
- **MS-3 Register on every BitBox02.** A BitBox02 registers the multisig account when it is connected for a key set it
  does not hold yet: it shows the threshold and the three keys, and the user confirms. The page says to compare the keys
  with those the other BitBox02 show and with the kept wallet sheet, never with the page alone. The name on the device
  is `DFX Multisig <checksum>`, the checksum of the wallet sheet. The last BitBox02 read registers while it is still
  connected, the others are connected once more, and the setup goes on only when all have registered. A BitBox02 that
  holds the account already asks nothing. The firmware stores 25 multisig accounts; a registration it refuses shows the
  device error, and the setup does not end. Only the BitBox02 whose keys the setup has read register; another one, also
  one that holds the recovery words of this wallet, is refused. Every other view in which a BitBox02 can register the
  account (the check of an address, the proof, the take-over, the signing of a payment) shows the same instruction before
  the device is connected: compare the keys with the kept wallet sheet and the other BitBox02, never with the page or an
  address it shows. In B the two BitBox02 vouch for their own keys only, so the page says how to
  check the third one without it: another coordinator derives it at `m/48'/coin'/0'/2'` from the 12 recovery words.
- **MS-4 Bind.** The page then stores the key set at wallet-api, unbound, and binds it with the proof (POP-1 to POP-6):
  in B the wallet key signs, without a device; in C the BitBox02 that registered last. A key set another account holds
  is refused at the store (409 `DescriptorRegisteredElsewhere`), and the page goes on to the proof. "Not now", or a
  proof that is not given, leaves the key set unbound (MS-19).
- **MS-5 Show the sheet.** The setup ends with the wallet sheet (KEY-7): the descriptor with its checksum, with Copy and
  a text file, and why to keep it. It blocks nothing.
- **MS-6 Take over.** The view shows the wallet key with its origin and Copy, so another coordinator can build a wallet
  that holds it. The user pastes, types or scans the descriptor (KEY-5); the page lists its three keys, marks the wallet
  key and stores the key set as MS-4 says. With the wallet key in the set it binds at once, otherwise the user connects
  a BitBox02 of the set, which registers the account where it does not hold it yet and signs the proof. For a key set
  another account has bound wallet-api asks for a second key (`SecondProofRequired`): another BitBox02 of the set, or
  the wallet key; a device that gave the first proof is refused for the second. The view follows the lifetime of the
  challenge: when it ends before that, or while a BitBox02 is asked, the first proof is dropped at once with the sentence
  of `ProofInvalid`, the device is closed, and both keys sign again. A BitBox02 whose key is not in the set reads "This
  BitBox02 is not part of this wallet."
- **MS-7 A key of another maker** in a taken-over set is accepted: the wallet works with every two keys that are a
  BitBox02 or the wallet key.
- **MS-8 Limits.** wallet-api holds at most five key sets per account and blockchain; the page shows its refusal.

## Overview, receive, send, remove

- **MS-9 Overview.** Balance, history and outgoing payments are those of wallet-api's account view. Beside the balance
  the page shows `spendable`, the confirmed amount no payment holds. A payment on its way is shown on the key set whose
  own `outgoing` lists it. `unresolvedPayment` of the account is not read: it is the oldest queued payment of any wallet
  of the account, also of the DFX Web Wallet's own. There is no Cancel and no Speed up.
- **MS-10 Receive.** RCV-1 to RCV-7. Any BitBox02 of the set makes the check of the address; one that does not hold the
  account registers it first, with the instruction of MS-3. Opening the view reads the account once (RCV-4), and it
  shows the newest answer the page holds until that read answers. Every change of the address ends the check that was
  made or is running for the one before: its result is not shown, also not when that address comes back (RCV-5).
- **MS-11 Prepare.** The form, the destination check and the fee choice are those of the DFX Web Wallet's own send, with
  `spendable` as the upper bound. wallet-api prepares the payment and `@dfx.swiss/wallet` checks it before any key signs
  (PKG-4). Where "send all" needs more inputs than one payment takes (`TooManyInputs`), the page offers the highest
  amount one payment can send. A wallet that holds coins while `spendable` is 0 reads "Your coins cannot be sent yet:
  they are unconfirmed or held by a payment that is not final." Send is offered only for a bound key set, without a
  payment that is still prepared, and in a browser that reaches a BitBox02.
- **MS-12 Confirm.** "Check the payment" shows the recipient, the amount, the fee and its rate, the change, the time
  until which the payment can be signed and "0 of 2 signatures". The confirmation with the passkey or the password runs
  before the first key signs.
- **MS-13 Sign.** In B the wallet key signs first, without a prompt of its own, then one BitBox02; "Sign with two
  BitBox02 instead" leaves the wallet key out of this payment; the next one starts with the wallet key again. In C two BitBox02 sign one after the other. wallet-api counts the
  signatures (`combine`). A device that fails or is unplugged before the first signature releases the payment; after it
  the first signature stays, the page says so, and another BitBox02 can sign.
- **MS-14 Two different keys.** A BitBox02 that has signed reads "This BitBox02 has already signed. Unplug it and
  connect another one." and is not asked again.
- **MS-15 Submit.** With two signatures the page submits. A confirmation that has expired by then is asked for once
  more; one that is declined or fails releases nothing: the page shows its sentence with "Confirm again" and "Cancel",
  and Cancel releases the payment. From the start of the submit until its outcome was seen the payment keeps its view, also without internet, as the desk
  keeps its send page. "Try again" after a failed submit first reads the account; each further step starts only while
  this view still runs the payment, its session is open and the browser is online, and a new confirmation also needs a
  key set that may send and a payment that has not expired. Where one of these is missing nothing starts, and the
  outcome of a payment that may have been submitted stays unknown. A payment the account lists as refused by the
  network (`rejected`) or as not sent (`failed`) has not ended: wallet-api turns both back when a block or another node
  shows the transaction. While the account lists such a payment of the key set, Send shows it with its transaction and no
  form, and no other payment is prepared, whatever the page has drawn: the fresh account answer decides before the
  prepare. A payment listed as replaced is over and holds nothing.
- **MS-16 Lifetime.** A prepared payment can be signed as long as wallet-api keeps it (60 minutes by default). At that
  moment the review, the confirmation, the signing and "Confirm again" end with the sentence for an expired payment, also
  while an answer of wallet-api to one of them is still to come; no submit starts after it. A payment wallet-api
  still lists for the key set, after a reload for example, is shown with "Discard", and no second one is prepared beside
  it. When its time ends the overview shows it no longer and reads the account; Send is offered as that answer says. A
  read that fails is repeated by itself after 1 s, 2 s, 4 s and so on up to 30 s, until one answers, the session ends,
  the internet is lost or the page closes, also when another view of the wallet was opened meanwhile; until then the data
  shown is marked as older. After an answer the account is not read again for this payment. On a device whose clock is ahead a
  payment can end early on the page; what its coins do is wallet-api's answer. The idle lock stays as it is, and the
  signing view says so beside the time.
- **MS-17 Remove.** "Remove from this account" deletes the registration at wallet-api, which refuses it while a payment
  of the wallet is prepared or queued. The coins stay where they are; adding the wallet again finds them.
- **MS-18 Lock, sign-out, lost connection.** Each ends the send at once, also while a BitBox02 holds the request; what
  the device answers later is dropped and the signatures of the tab are gone. Before the first signature the payment is
  released, after it, or while the second confirmation is open, it stays at wallet-api and is offered with "Discard".
  The page says how the payment ended: on the login form after a lock, above its overview after a lost connection.
  A BitBox02 belongs to the view that connected it: leaving the view, a lock, a sign-out, another session and a lost
  connection end a connect that still runs. No device chooser opens after that, and a BitBox02 that answers late is
  disconnected at once and asked nothing. Each session has a page of its own; a request started in one is not sent in
  the next.
- **MS-19 A key set that is not bound** shows its balance, its history and its receive address, offers no send and no
  amount that can be sent, and offers the proof of MS-6.

## Sentences

Every refusal of wallet-api is read by its code (`passkey-error-text.ts`); the device errors are those of
`DEVICE_ERROR_TEXT` in `src/hardware/device-transport.ts`.

| Condition                                                                           | Sentence                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Firmware below PLT-2                                                                | Update the firmware of your BitBox02 in the BitBoxApp.                                                                                                                                                                                                         |
| A prompt is refused on the BitBox02 (PKG-3)                                         | You declined on the BitBox02. Nothing was signed or stored.                                                                                                                                                                                                    |
| The same after another key has signed (MS-6, MS-13)                                 | You declined on the BitBox02. The first signature stays.                                                                                                                                                                                                       |
| The second BitBox02 refuses the message or the payment itself (MS-6, MS-13)         | This BitBox02 did not sign. The first signature stays.                                                                                                                                                                                                         |
| The BitBox02 is not a key of the wallet                                             | This BitBox02 is not part of this wallet.                                                                                                                                                                                                                      |
| The same BitBox02 again in a setup                                                  | This BitBox02 is already part of the wallet. Unplug it and connect another one.                                                                                                                                                                                |
| The same BitBox02 again while signing                                               | This BitBox02 has already signed. Unplug it and connect another one.                                                                                                                                                                                           |
| Two keys of one device (`KeyFingerprintRepeated`)                                   | Two keys of this wallet belong to the same device.                                                                                                                                                                                                             |
| Not a supported descriptor                                                          | Only a 2-of-3 native segwit multisig can be added: wsh(sortedmulti(2, …)).                                                                                                                                                                                     |
| A key of the descriptor without its origin (KEY-5)                                  | Each key of the wallet needs its origin, for example [fingerprint/48h/0h/0h/2h].                                                                                                                                                                               |
| A second key is needed (`SecondProofRequired`)                                      | Another wallet account uses this wallet. Confirm with a second key to move it.                                                                                                                                                                                 |
| The proof is wrong, used or expired (`ProofInvalid`)                                | This confirmation could not be checked or is no longer valid. Please confirm again.                                                                                                                                                                            |
| The registration is not bound to this account (`ProofRequired`)                     | This wallet is not confirmed for this account. Confirm it with its key to send.                                                                                                                                                                                |
| Too many open proof requests (`ProofRateLimited`)                                   | The sentence the wallet has for a rate limit (`PASSKEY_ERROR_RATE_LIMITED`).                                                                                                                                                                                   |
| A payment of the wallet is prepared or queued (`WalletPaymentPending`, HW-6, MS-17) | The sentence the wallet list has for that code.                                                                                                                                                                                                                |
| The limit of key sets is reached (`TooManyDescriptors`, MS-8)                       | This account already has the most multisig wallets. Remove one to add another.                                                                                                                                                                                 |
| The proof message has not the form of POP-2                                         | This request could not be checked. Nothing was signed.                                                                                                                                                                                                         |
| The prepared payment does not match the entry (PKG-4)                               | This payment does not match what you entered. Nothing was signed.                                                                                                                                                                                              |
| A payment of the key set is listed as refused or not sent (MS-15)                   | An earlier payment of this wallet was not accepted by the Bitcoin network and can still be confirmed. No new payment can be started until it is confirmed or replaced.                                                                                         |
| The multisig wallet holds coins and none can be spent now (MS-11)                   | Your coins cannot be sent yet: they are unconfirmed or held by a payment that is not final.                                                                                                                                                                    |
| The address differs (RCV-3, RCV-5)                                                  | The texts of RCV-3 and RCV-5.                                                                                                                                                                                                                                  |
| The receive address has changed (RCV-4)                                             | The previous address was used. This is your new address.                                                                                                                                                                                                       |
| No receive address: the wallet is still scanned (`scanning`, RCV-3)                 | This account has no address yet. Try again in a moment.                                                                                                                                                                                                        |
| No receive address: the cap of the wallet account (`address-cap`, RCV-3)            | This wallet account already watches as many addresses as it can. No receive address is shown for this wallet.                                                                                                                                                  |
| No receive address: the wallet could not be read (`sync-error`, RCV-3)              | No receive address is available for this wallet right now.                                                                                                                                                                                                     |
| The BitBox02 still shows a request that was given up (APP-3)                        | The BitBox02 still shows an earlier request. End it on the device or unplug it, then connect again.                                                                                                                                                            |
| No internet                                                                         | Your own-key wallets are not available offline.                                                                                                                                                                                                                |
| wallet-api names other keys for a known key set                                     | DFX named other keys for a multisig wallet than before. This wallet is not shown and sends nothing. Your coins belong to the keys on your wallet sheet.                                                                                                        |
| The key set may no longer send before the submit                                    | This multisig wallet can no longer send from this account. Nothing was sent.                                                                                                                                                                                   |
| A BitBox02 may ask to add the wallet (MS-3), outside a setup                        | If the BitBox02 asks to add this wallet, compare the three keys it shows with the wallet sheet you kept and with the keys the other BitBox02 show. Never compare with this page, also not with an address it shows. If a key differs, decline on the BitBox02. |

The page keeps the code of a refusal as the wallet client gives it. A payment whose time is over on this device ends with
the sentence of an expired payment without asking wallet-api; the confirmation is not offered again after that.

## What the views without internet keep

The display cache of the offline view (CONTRIBUTING.md, "The device never stores wallet data", item 5) has no entry of
its own for these wallets, no key set, address, wallet sheet or prepared payment. It keeps what the desk shows, and the
desk's total, holdings and history count the coins and payments of a key set as those of every wallet of the account. A
release that cannot reach wallet-api is left to the lifetime of the prepared payment, which is offered with "Discard".

## What the devices do and what wallet-api does

- A BitBox02 keeps its key. The app reads only the public account key with its master fingerprint and path, and asks the
  device to register the multisig account, to show an address, to sign the message of the proof or to sign a payment.
- The wallet key of configuration B is derived in the memory of the open tab from the seed of the DFX Web Wallet at
  `m/48'/coin'/0'/2'` (KEY-2, KEY-3) and is wiped with the key ring when the wallet locks. wallet-api gets its public
  key only.
- wallet-api stores a key set as its descriptor (`POST /v1/wallet/ultra/:blockchain/descriptor`), derives and watches
  its addresses, names the receive address and the spendable amount, prepares the payment, counts the signatures and
  submits it. A signature that is not submitted yet is in the memory of the tab only.
- A BitBox02 with a firmware below 9.29.0 is refused (PLT-2). A request the page gave up may still stand on the display
  of the device: where the next connection stays unanswered for five seconds, or fails, the page says to end the earlier
  request on the device or to unplug it.

## Modules

| Module                                                             | What it does                                                                                                      |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `src/hardware/multisig-transport.ts`                               | Opens a BitBox02 as one key of a key set, checks that only a public account key leaves, closes it                 |
| `src/components/home/wallet/passkey-ultra.tsx`                     | `/wallet/ultra`: the introduction, the choice of a setup, the setups with a key of DFX; renders the own-key views |
| `src/components/home/wallet/passkey-hardware-multisig.tsx`         | The own-key views of `/wallet/ultra`: which one shows, the offline sentence, how a payment ended                  |
| `src/components/home/wallet/passkey-hardware-multisig-account.ts`  | The key sets of the open session, from the Ultra account view, and whether wallet-api offers them                 |
| `src/components/home/wallet/passkey-hardware-multisig-api.ts`      | A key set as this device reads its descriptor, and the sentences of its errors                                    |
| `src/components/home/wallet/passkey-hardware-multisig-device.ts`   | The one BitBox02 these views hold: connecting it, running a request on it, giving it up                           |
| `src/components/home/wallet/passkey-hardware-multisig-parts.tsx`   | The parts the views share: the keys, the connect button with its pairing code, the wallet sheet                   |
| `src/components/home/wallet/passkey-hardware-multisig-setup.tsx`   | A new wallet (MS-2 to MS-5)                                                                                       |
| `src/components/home/wallet/passkey-hardware-multisig-add.tsx`     | The take-over (MS-6)                                                                                              |
| `src/components/home/wallet/passkey-hardware-multisig-proof.tsx`   | The proof that binds a key set                                                                                    |
| `src/components/home/wallet/passkey-hardware-multisig-wallet.tsx`  | The overview of a key set with the prepared payment, the sheet, the proof and the removal; its Receive view       |
| `src/components/home/wallet/passkey-hardware-multisig-send.tsx`    | The send view, on the send form of the DFX Web Wallet                                                             |
| `src/components/home/wallet/passkey-hardware-multisig-payment.ts`  | The steps of a payment of a key set and what the page shows when one fails                                        |
| `src/components/home/wallet/passkey-hardware-multisig-receive.tsx` | The Receive view with the check on a BitBox02                                                                     |

Every send runs through `multisigSend` of `wallet-client.ts` with the payment confirmation of the wallet
(CONTRIBUTING.md, "A feature switch exists only once").

## Dependencies

- `@dfx.swiss/wallet` `2.0.0-beta.37`, `@dfx.swiss/react` `2.0.0-beta.54` and `@dfx.swiss/core` `2.0.0-beta.54`, the
  pins of the app; the parts below came with DFXswiss/packages#440 (wallet `2.0.0-beta.26`, core `2.0.0-beta.16`): the multisig signer of the BitBox02, the send of a key set (`MultisigSend`), its descriptor
  (`MultisigWallet`), the wallet key, the receive address (`walletReceiveAddress`) and the Ultra calls of `WalletApi`.
- wallet-api: the feature `ultra`, the Ultra account view with `ownKeys` and the routes below
  `/v1/wallet/ultra/:blockchain/`. A wallet-api without them gets the page the table above names.

## Tests

The unit tests `src/__tests__/passkey-hardware-multisig*` and `hardware-multisig-transport.test.ts` drive every view with
a stand-in of the device and of the send of the package, and `e2e/passkey-own-keys.spec.ts` holds the screens. Not
proven yet:

- **The flows against the real wallet-api and a BitBox02**: the scenarios PW-MS of `docs/own-key-wallets.md`, section
  6.4. They need the routes of steps 2 and 5 of its section 7 and the device fixtures of step 4.
- **A refusal on the BitBox02**: the published simulator confirms every prompt (`docs/own-key-wallets.md`, section 8.2,
  proof 6). Unit tests prove the sentences with a stand-in of the device; the functions count as done only with PW-MS-037
  to PW-MS-039.
