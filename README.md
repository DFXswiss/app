# DFX Services

Reusable web widget to buy, sell and swap crypto assets

> **News is pushed to the user within one second.** When something on the screen of the open app is outdated, the change
> has to be sent to the app right away; no part of the way may wait for a schedule. Paths that still do are defects
> awaiting repair. The binding rule is
> [CONTRIBUTING.md](CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based).

![ ](https://dfx.swiss/images/app/iframe.png)

## Where wallet logic lives

Wallet logic, data preparation, and calculations belong in
[DFXswiss/wallet-api](https://github.com/DFXswiss/wallet-api). This repository stays a thin client for that wallet.
The binding rule is [CONTRIBUTING.md](CONTRIBUTING.md#where-the-logic-lives).

## Local Development

### Prerequisites

- **Node.js** (LTS version) - [Download](https://nodejs.org)
- **DFX API** running locally - see [API repository](https://github.com/DFXswiss/backend#local-development)

### Quick Start

```bash
# 1. Start the API first (in the backend repository; local folder is still named api)
cd ../api
docker-compose up -d
npm run start:local

# 2. Then start the app (in this repository)
cd ../app
npm install
npm run start
```

The app will be available at http://localhost:3001

### Configuration

Copy `.env.sample` to `.env` and adjust as needed:

```bash
cp .env.sample .env
```

| Variable               | Default               | Description                      |
| ---------------------- | --------------------- | -------------------------------- |
| `PORT`                 | 3001                  | Services port                    |
| `REACT_APP_PUBLIC_URL` | http://localhost:3001 | Public app URL (login redirects) |
| `REACT_APP_API_URL`    | http://localhost:3000 | API URL                          |
| `TEST_SEED`            | -                     | Test wallet mnemonic (E2E tests) |
| `TEST_EMAIL`           | -                     | Test email (E2E tests)           |

### Developing against STG

Running the app on your machine (`http://localhost:3001`) against the hosted staging API is allowed and needs no
local backend:

```bash
npm install
npm run start:stg        # or REACT_APP_API_URL=https://stg.api.dfx.swiss in .env, then npm start
```

The DFX Web Wallet (`/wallet`) works there as well. On localhost the app takes its wallet environment from the API it
runs against (`stg`: STG login message, STG networks) and uses the WebAuthn relying party `localhost`; the STG
wallet-api accepts `http://localhost:3001` as a second relying party for exactly this (its setting
`PASSKEY_LOCAL_ORIGIN`). What that means for you:

- Keep the default port `3001`. Another port is refused by the STG wallet-api (CORS and passkey check).
- Passkeys you create on localhost are local test passkeys: separate from those of
  [stg-app.dfx.swiss](https://stg-app.dfx.swiss), with their own wallets. A passkey of stg-app.dfx.swiss is not offered
  on localhost, and the other way round.
- DEV works the same way with `npm run start:dev`, once the DEV wallet-api has the same setting.
- Production is not allowed from localhost: against `https://api.dfx.swiss` the wallet shows "The wallet is not
  available on this host." Passkeys of [app.dfx.swiss](https://app.dfx.swiss) only work on app.dfx.swiss.

### NPM Scripts

| Command                  | Description                                                                    |
| ------------------------ | ------------------------------------------------------------------------------ |
| `npm start`              | Start with local API (from `.env`)                                             |
| `npm run start:dev`      | Start with dev API                                                             |
| `npm run start:stg`      | Start with staging API (see [Developing against STG](#developing-against-stg)) |
| `npm run build`          | Build for production                                                           |
| `npm run build:dev`      | Build for dev environment                                                      |
| `npm run build:stg`      | Build for staging environment                                                  |
| `npm run widget:stg`     | Build widget for staging                                                       |
| `npm run test:e2e`       | Run the by-hand Playwright specs (project `local`) against the dev API         |
| `npm run test:e2e:local` | Run the by-hand Playwright specs (project `local`) against the `.env` API      |

## Usage

DFX Services can be integrated in four different ways,

- as a [standalone page](#standalone) (with browser redirect)
- in an [Iframe](#iframe) (not recommended)
- using a [web component](#web-component)
- as a [React component](#react-component) (NPM package)

and supports two different login modes,

- [direct login](#direct-login) (session is provided directly on opening)
- [wallet login](#wallet-login) (the user connects a wallet to DFX services).

**Content**

- [Integration](#integration-types)
- [Authentication](#authentication-modes)
- [Parameters](#query-parameters)
- [Closing](#closing)
- [Code examples](#code-examples)

### Integration Types

#### Standalone

DFX services can be integrated using a browser redirect to [app.dfx.swiss](https://app.dfx.swiss/) with the desired parameters (see [below](#query-parameters)). For standalone usage, the `redirect-uri` parameter should be provided. On cancel or completion, the user will be redirected to this URI (see [redirect](#redirect)).

#### Iframe

DFX services can be integrated by opening [app.dfx.swiss](https://app.dfx.swiss/) with the desired parameters (see [below](#query-parameters)) in an Iframe. See the [code example](#iframe-example) below. The `allow="clipboard-write"` attribute should be set on the Iframe, as Chromium-based browsers reject `navigator.clipboard.writeText` in cross-origin Iframes without it.

The DFX Web Wallet (`/wallet` and its subpages) does not run in an Iframe. Loaded directly, these pages are served with `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: DENY`, so the browser refuses to frame them. Inside a framed app (reached by in-app navigation from another page), the app hides the wallet entries and shows on the wallet pages only a link that opens the DFX Web Wallet in its own tab; it never starts the passkey login or shows the wallet there. Open the DFX Web Wallet in its own tab or window.

The settings (`/settings`) stay embeddable: they are served without a frame restriction, both after in-app navigation and when loaded directly, so reloading a framed app that stands on the settings keeps working. In an Iframe or the widget, however, the settings do not offer deleting the account, an address or a bank account; renaming, editing, language, currency and the other settings stay available. Instead of the Delete account button, the Danger Zone shows a note with a link that opens the settings in their own tab, where these actions are available.

On cancel or completion, a message will be sent on the window object of the browser. See [below](#close-message) for details on the message format. Only accept messages whose `event.origin` is `https://app.dfx.swiss` and whose `event.source` is the Iframe's `contentWindow` (see the [code example](#iframe-example)). If a redirect URI is specified, the user will be redirected to this URI (see [redirect](#redirect)).

#### Web Component

DFX services can be integrated as a web component. See the [code example](#web-component-example) below. The desired parameters (see [below](#query-parameters)) can be supplied as attributes.

For web component integration, a closing callback (`on-close` attribute) should be provided. On cancel or completion, this callback is called. See [below](#close-message) for details on the message format.

The web component and the [React component](#react-component) take their parameters, including `session`, only from their attributes or props, never from the query of the embedding page's own URL (including `feature`) or from parameters an earlier instance stored in the page's `localStorage`, and they leave the embedding page's address unchanged. Each mount starts with the credentials it is given: a session that an earlier instance left in the page's `localStorage` is discarded, so without `session`, or `address` together with `signature`, the user starts logged out and logs in with a wallet (see [wallet login](#wallet-login)).

Logins that leave the page and return through a link — the e-mail login link — do not return to the embedding page. They continue in the DFX app ([app.dfx.swiss](https://app.dfx.swiss/)), where the user arrives logged in at the selected service. Of the parameters supplied to the widget as attributes, only the personal IBAN provider (`personal-iban`) is carried over to the app; others, such as a preselected asset or amount, are not. Sign-up parameters sent with the login request itself, such as `wallet`, still apply. The login redirect carries the session, so the API only accepts the DFX app itself as its target.

#### React Component

DFX services can be integrated as React component from the [`@dfx.swiss/services-react` NPM package](https://www.npmjs.com/package/@dfx.swiss/services-react). See code example [below](#react-component-example). The desired parameters (see [below](#query-parameters)) can be supplied as props.

Similar to the Web Component, the React component requires a closing callback (`onClose` prop) to be provided. On cancel or completion, this callback is called. See [below](#close-message) for details on the message format.

### Authentication Modes

#### Direct Login

Credentials can be provided directly when opening DFX services. This is recommended for integrators with access to the wallet of the user. The services can be opened with a JWT access token for DFX API. Details on the authentication can be found in the [API documentation](https://github.com/DFXswiss/backend#registration). Use the following parameter.

- `session`: access token for the DFX API

In the standalone app, a direct login (`session`, or `address` with `signature`) signs in at once when the browser has no DFX session or the session belongs to the same account. When the browser is signed in to another account, the app first asks the user to keep the current account or to switch; keeping it drops the link's parameters, and switching loads the link again without `hide-target-selection`. A malformed or expired `session` never replaces an existing session, and a link of the same account that the API rejects gives the existing session back.

When using direct login, the type of service (`buy`, `sell` or `swap`) should be preselected. For standalone or Iframe integration, the service type needs to be added as URL path (e.g. `app.dfx.swiss/buy`). For web/react component integration the `service` attribute can be used.

For selling or swapping, the integrator should provide the available asset balances (see `balances` [parameter](#query-parameters)). Additionally, the integrator finally has to initiate the corresponding blockchain transaction, as the widget does not have the right to do so (see [closing](#closing) and [integration](#integration-types) chapters for more details).

#### Wallet Login

If no credentials are provided during opening, the user will be presented with a guided tour. He will be asked to connect a wallet of his choice, which will be used to log in to DFX. The following wallets are currently supported (depending on the crypto asset the user selects).

- DFX Web Wallet: the browser wallet of this app (`/wallet`), opened with a passkey or with e-mail and password; in the wallet selection it is offered to every visitor
  with the switch `walletEntryPoints` (its value per environment is in `src/config/features/`); with the switch off it
  is offered on dev/stg and only with `?feature=Passkey` on [app.dfx.swiss](https://app.dfx.swiss/); opening
  `/wallet` (or one of its subpages) directly needs neither. The login's wallet selection (`/login` → Crypto wallet
  and `/login/wallet`) does not offer it; the other wallet selections that list it offer it under the rules above. The passkey ceremony runs only on a host that the installed
  `@dfx.swiss/wallet` names as its relying party: the pinned `1.2.0-beta.8` names `app.dfx.swiss`,
  `dev-app.dfx.swiss`, `stg-app.dfx.swiss` and `localhost`; on every other host the wallet shows
  "The wallet is not available on this host."
- Mobile apps
  - [DFX BTC Taro Wallet](https://dfx.swiss/app/btc) (only in integrations that select it via `mode`)
  - All apps compatible with [WalletConnect](https://walletconnect.com/explorer?type=wallet)
- Browser extensions
  - [MetaMask](https://metamask.io/)
  - [Rabby](https://rabby.io/)
- Hardware wallets
  - [BitBox](https://bitbox.swiss/)
  - [Ledger](https://www.ledger.com/)
  - [Trezor](https://trezor.io/)
- CLI (custom login with address and signature)

### Query Parameters

DFX services supports the following parameters. Note that for the React component, the parameters are written in _camelCase_, e.g. `assetIn` instead of `asset-in` (see [React component example](#react-component-example)).

**General parameters**

- Settings

  - Language (`lang`): app language (`en`, `de`, `fr`, `it`)

- User information

  - E-mail (`mail`): user email; pre-fills the email field of the KYC contact step and of the email form after a purchase. The address is sent only when the user submits and confirms that form
  - Wallet (`wallet`): wallet/client identifier (name or ID), used for sign up, see [API documentation](https://github.com/DFXswiss/backend#initial-wallet-setup-optional) (optional, but recommended); without it and without an invitation the DFX Web Wallet signs up with `WebWallet` while the DFX API names that wallet type, else without a wallet
  - Invitation (`invite`): wallet name of an invitation link; it takes the place of `wallet` at the next DFX sign-in,
    also of a `wallet` that a later link brings, is kept for later visits and launches until another invitation
    replaces it (an empty `invite` changes nothing), and makes the DFX Web Wallet sign in to DFX as soon as it is open,
    also over an open DFX session of another account (DFX API switch for invitation links, reported as `invitation` by
    `GET /v1/auth/invite/config`). It belongs to the browser, never to an account: every change of the DFX session ends
    it - the sign-in that carried it (it is used once), a switch to another account or address, and a logout (SEC-275).
    With the DFX API's switch `pendingInvite` as well, the DFX API keeps the invitation instead
    (`POST /v1/auth/invite`): the app sends it there at once and keeps only the returned key (`localStorage`
    `dfx.srv.inviteKey`) and the invite of the current visit in memory; the first sign-in, also a mail sign-in, sends
    the key as `inviteKey`, the API redeems the invitation and the app deletes the key. The DFX Web Wallet signs in for the invitation while the
    API reports it as pending (`GET /v1/auth/invite`)
  - Referral code (`refcode`): sign-up referral code
  - Special code (`special-code`): special/promo code; a logged-in user sees the code and adds it to the account only by confirming it (the login itself does not send it)
  - KYC personal data (`account-type`, `first-name`, `last-name`, `street`, `house-number`, `zip`, `city`, `country`, `phone`, `organization-name`, `organization-street`, `organization-house-number`, `organization-zip`, `organization-city`, `organization-country`): pre-fill the KYC personal data form; `account-type` is `Personal`, `Organization` or `SoleProprietorship`, the countries are given by symbol (e.g. `CH`) or name. The data are sent only when the user submits the form

  A link is written by whoever sent it, so none of these user parameters changes the account by itself. They apply to the visit that brought them only: unlike the other parameters, they are not stored for a later visit. Parameters an earlier visit stored are dropped when another account logs in.

- Transaction information

  - Payment method (`payment-method`): the payment method (buy only, `bank`, `instant` or `card`)
  - Bank account (`bank-account`): the bank account to send the money to (sell only). The parameter is a suggestion: an IBAN of the customer's own bank accounts is preselected only while no account is selected and never replaces the customer's choice; a new IBAN is shown to the customer and added to the account only after the customer confirms it with "Add bank account". The parameter applies to the visit that brings it and is not stored for later visits.
  - Input amount (`amount-in`): the amount to sell or swap (in input asset)
  - Output amount (`amount-out`): the amount to receive (in output asset) (_TBD_)
  - Assets: (`assets`): crypto asset filter
  - Input asset: (`asset-in`): the asset to sell or swap (crypto asset or currency)
  - Output asset (`asset-out`): the asset to receive (crypto asset or currency)
  - External transaction ID (`external-transaction-id`): a custom ID to track the transaction
  - Personal IBAN provider (`personal-iban`; React prop: `personalIban`): explicit personal IBAN bank selection for buy (e.g. `frick` for Bank Frick). Example: `/buy?asset-in=EUR&personal-iban=frick`. Requires EUR, bank payment, and KYC50. There is no silent fallback: invalid or unknown provider values are blocked locally and are not sent to the API — the customer sees a translated "provider not recognized" message instead of silently falling back to an ordinary bank-transfer quote. A recognized selector is applied directly to the quote request; there is no confirmation step. Issuing the personal IBAN is gated on an initialized wallet and an authenticated customer (a decoded, current session from the SDK); while either is missing, the widget withholds the request instead of quoting without the selector. Known QuoteError tokens for valid selectors (payment method, KYC level 50, issuance failure, currency mismatch) have translated customer messages; other raw API error texts are shown as returned. On the Web Component, later attribute **and** property changes on an already-connected element (set, empty string, or remove) update the active purchase without a full re-init. Other widget parameters — including `session`, `address`, and `signature` credentials — remain initialization-only: changing them on an already-mounted React integration or connected Web Component does not reauthenticate the instance; remount it to change customers. In the standalone/browser integration, `personal-iban` is kept in the address bar after init (unlike most other query parameters, which are removed once read), so redirects and browser back/forward can re-derive the requested selector. If the selector cannot be honored for the current offer — the offer turned out not to be EUR/bank-transfer, or a Frick response failed its compatibility check — the customer must explicitly acknowledge continuing without the personal IBAN before ordinary bank details are shown; this acknowledgement is unrelated to the (now-removed) confirmation step, applies only to the current offer, and resets as soon as the requested selector itself changes. Reopening a past transaction's invoice or receipt (transaction list) can separately fail to reconstruct a stored personal IBAN / bank selection (e.g. bank no longer available or no longer active); those failures show their own translated, row-scoped error message (a different mapping from the buy-flow tokens above), with the raw API text as fallback for unrecognized errors.

#### Personal IBAN authentication test boundary

Automated coverage exercises the selection hook (`usePersonalIbanSelection`) with static renders of the real hook under different fixed initial auth-context values and different initial routes/widget params, and verifies the real quote screens at the boundary available to Jest. It does **not** verify these two production authentication guarantees:

- the real SDK's `session` is decoded from the JWT and is not cleared when the token expires (only its separate `isLoggedIn` flag tracks expiry) — a browser test with a real, expiring token is needed to confirm the widget withholds issuance across that window, and that `personal-iban` survives the real login redirect and is applied only once a fresh, authenticated session exists;
- the real logout → browser Back → reload initialization chain fully remounts the app (and its authentication context), so no authenticated session or per-offer acknowledgement can carry into the next customer.

Check both flows manually. Meaningful automated coverage is achievable only with a browser test against the real app plus controllable authentication (normally the local API/authentication stack) and inspection of the real `receiveFor` request. Individual test files mock `@dfx.swiss/react` locally via `jest.mock` (about 37 files; there is no setup-level global mock), so Jest still substitutes a fake SDK module and cannot exercise the production token parser/provider, application guards, wallet initialization, redirects, or a real document reload.

_Hint: Asset selection parameters may be overwritten when using [wallet login](#wallet-login)_

**Direct login parameters**

- Access token (`session`): access token for the DFX API
- Balances (`balances`): wallet balances of the user (recommended for sell and swap), usage example: `balances=0.35@113,12.3@111`
- Blockchain (`blockchain`): filter for the asset selection (useful if the user has a multi-chain address)
- Blockchains (`blockchains`): supported blockchains to which the user can switch

**Special parameters**

- Redirect URI (`redirect-uri`): URI to redirect the user to after cancel or completion (only for [standalone](#standalone) or [Iframe](#iframe) integration, see [closing](#closing))
- Headless (`headless=true`): hides the menu bar
- Borderless (`borderless=true`): removes the page padding
- Dark mode (`dark=1` or `theme=dark`; `dark=0` or `theme=light` for the light mode): sets the theme of the app for this and every later visit in the same browser. Only for the [standalone](#standalone) app and the [Iframe](#iframe); the web component and the React component are always light, and so is the DFX Web Wallet (`/wallet`).
- Hide target selection (`hide-target-selection=true`; React prop: `hideTargetSelection`): hides the wallet address selection on buy, sell and swap. Only for an embedded app ([Iframe](#iframe), [web component](#web-component) or [React component](#react-component)); a page opened on its own ignores it. It holds for the current page only and is never stored. Buy and swap still show the receiving address read-only.

#### Hints

- To select an asset, either the name of the asset (e.g. `BTC`, caution when using multi-chain accounts - not recommended), the unique name (e.g. `Ethereum/ETH`) or the DFX asset ID (get from the asset endpoint `GET /v1/asset`) can be used.
- To select a currency, either the name (e.g. `USD`) or the DFX fiat ID (get from the fiat endpoint `GET /v1/fiat`) can be used.
- To select a bank account, either an IBAN, the account id or the account label (get from the bank accounts endpoint `GET /v1/bankAccount`, authentication required) can be used.

### Closing

There are multiple types of closings.

- Cancel: user cancelled the service
- Buy: user wants to buy crypto
- Sell: user wants to sell crypto
- Swap: user wants to swap crypto

In case of a sell or swap, the service returns the information (`isComplete`) as to whether the required blockchain transaction has already been executed or not. If `isComplete` is set to `false`, the integrator should initiate the corresponding transaction to complete the sell/swap. A sell paid from the DFX Web Wallet is closed as a cancel when, before the close, its payment is being or was cancelled or the Bitcoin network refused it (its outcome is open: it can still be confirmed): the integrator must neither record the sell as paid nor initiate a payment for it.

#### Redirect

If a redirect URI was provided (`redirect-uri` parameter), the user will be redirected to this URI on cancel or completion. Depending on the type of closing, a suffix will be appended to the URI and parameters will be provided. The redirect URI is kept for the current browser session only (`sessionStorage`): a page opened in a new session without `redirect-uri` does not redirect. A login by mail link carries the redirect URI in the link, so the page the link opens keeps it for its own session. The `redirect-uri` parameter is followed only for known return targets; any other value is ignored as if no `redirect-uri` was given.

- Cancel: redirected to `{redirect-url}`
- Buy: redirected to `{redirect-url}/buy`
- Sell/swap: redirected to `{redirect-url}/sell` or `{redirect-url}/swap` with the following parameters:

  - `routeId`: sell/swap route ID (get details from the sell route endpoint `GET /v1/sell/{id}` or the swap route endpoint `GET /v1/swap/{id}`, authentication required)
  - `amount`: amount to send
  - `asset`: asset to send
  - `blockchain`: transfer blockchain
  - `isComplete`: is `true`, if blockchain transaction is already executed
  - `orderUid`: uid of the order the user confirmed; the order's status page is `https://app.dfx.swiss/tx/<orderUid>` and `GET /v1/transaction/single?order-uid=<orderUid>` returns the full transaction with the user's session token and a public summary without it

On the sell and swap pages (`/sell`, `/swap`), a sell or swap the integrator still has to pay (`isComplete` is `false`) is redirected as soon as the user confirms. The page keeps the redirect URI after that redirect, also across a reload in the same browser session. If the page stays open, for example because an in-app browser intercepts the redirect, it behaves as it did before the redirect: the user can confirm again after a short wait and each further confirmation redirects; another close (for example a cancel) redirects once and then drops the redirect URI. An integrator must therefore expect more than one redirect, possibly with other parameters.

#### Close Message

The following data format is used for the close message ([Iframe](#iframe), [web component](#web-component) or [React component](#react-component) integration).

```ts
enum CloseType {
  CANCEL = 'cancel',
  BUY = 'buy',
  SELL = 'sell',
  SWAP = 'swap',
  PAYMENT = 'payment',
}

interface CloseMessage {
  type: CloseType;
  isComplete?: boolean; // is 'true', if transaction is already executed
  buy?: BuyPaymentInfoDto;
  sell?: SellPaymentInfoDto;
  swap?: SwapPaymentInfoDto;
}
```

`BuyPaymentInfoDto`, `SellPaymentInfoDto` and `SwapPaymentInfoDto` are the payment info objects returned by the DFX API.

### Code Examples

#### Iframe Example

```html
<script>
  window.addEventListener('message', (event) => {
    const iframe = document.getElementById('dfx-services');
    if (event.origin !== 'https://app.dfx.swiss' || event.source !== iframe?.contentWindow) return;

    handleClose(event.data);
  });

  function handleClose(message) {
    try {
      /* ADD YOUR CODE HERE */
    } catch (e) {
      console.error('Failed to handle Iframe message:', e);
    }
  }
</script>

<iframe
  id="dfx-services"
  src="https://app.dfx.swiss"
  height="600"
  width="450"
  style="border: 0"
  allow="clipboard-write"
></iframe>
```

#### Web Component Example

```html
<script defer="defer" src="https://app.dfx.swiss/widget/v1.0"></script>
<script>
  function handleClose(data) {
    /* ADD YOUR CODE HERE */
  }
</script>

<h1>DFX Services in a Widget</h1>

<dfx-services on-close="handleClose" session="{ACCESS_TOKEN}">Loading ...</dfx-services>
```

#### React Component Example

```tsx
import { DfxServices, Service, CloseMessage } from '@dfx.swiss/services-react';

function App() {
  const handleClose = (data: CloseMessage) => {
    /* ADD YOUR CODE HERE */
  };

  return <DfxServices headless="true" service={Service.BUY} session="{ACCESS_TOKEN}" onClose={handleClose} />;
}
```
