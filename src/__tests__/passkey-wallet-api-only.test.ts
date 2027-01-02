import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, posix } from 'path';
import * as ts from 'typescript';

// The real clients are checked in DFXswiss/packages: every WalletApi call stays below `wallet/` of the API URL it is
// given (packages/core/src/__tests__/wallet-api-base-url.test.ts). Here the test checks which API URL this app gives it.
const mockHttpClients: { apiUrl: string }[] = [];
const mockWalletApis: unknown[] = [];
jest.mock('@dfx.swiss/core', () => ({
  DfxHttpClient: function DfxHttpClient(options: { apiUrl: string }) {
    mockHttpClients.push(options);
    return { options };
  },
  WalletApi: function WalletApi(http: unknown) {
    mockWalletApis.push(http);
    return { http };
  },
}));
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

import { createWalletApi } from '../components/home/wallet/wallet-client';
import { Api } from '../config/api';

// Wallet client rule (CONTRIBUTING.md, "Wallet client rule"): the passkey wallet talks to wallet-api only. The wallet
// code of this app (src/components/home/wallet/passkey-*, wallet-client.ts, connect-passkey.tsx) calls no other
// service itself: no network global (fetch, WebSocket, ...), no network module, no third-party SDK that opens its
// own connections, no DFX API client or hook other than WalletApi and useWalletApi. Its WalletApi addresses only
// `<api>/v1/wallet/`.
//
// The one named exception (owner decision of 2026-12-01, drawn narrowly): passkey-dfx-account.ts signs the DFX login
// for the app's existing buy and sell flows and reads the DFX session contexts for it. With that same login it may ask
// the DFX API (`useApi`, POST historyGrant) for the read-only history credential, which it hands only to wallet-api
// (the owner's order of 2026-12-08, wallet-api's docs/architecture-rule.md). The owner's order for the fiat balances
// extends it to the orders of the EUR and CHF balances, which the page /wallet/fiat-balance places outside the wallet
// files. The owner's decision of 2026-12-30 extends it to the swap through DFX: with that same login exactly
// `PUT swap/paymentInfos`, without `includeTx`, and no other swap route of the DFX API (checked below, "the swap
// through DFX"); for a swap into its Lightning balance the wallet signs in its Spark address at that login. Wallet data
// (balances, history, prices, fees, the blocklist), the EUR and CHF balances included, never comes through the DFX API.
// Spark has no exception besides scan to pay: the Breez SDK is reported like any SDK with its own
// connections. The exception of scan to pay (owner decisions D1 and D2 of 2026-12-17, CONTRIBUTING.md "Wallet client
// rule"): passkey-lnurl-direct.ts sends the device's own GETs of scan to pay with `fetch` (GLOBAL_EXCEPTIONS).

const WALLET_DIR = join(__dirname, '../components/home/wallet');

/** Globals that send a request or open a connection; `Image` and `Audio` load from the URL they are given. */
const NETWORK_GLOBALS = new Set([
  'fetch',
  'fetchLater',
  'WebSocket',
  'WebSocketStream',
  'XMLHttpRequest',
  'EventSource',
  'sendBeacon',
  'RTCPeerConnection',
  'webkitRTCPeerConnection',
  'WebTransport',
  'caches',
  'Image',
  'Audio',
  'PaymentRequest', // fetches the payment method manifest from its URL
  'PresentationRequest',
]);

/** Globals that run code given as a string, which the check cannot read. */
const CODE_GLOBALS = new Set(['eval', 'Function']);

/** Timers that run their first argument as code when it is a string. */
const TIMER_GLOBALS = new Set(['setTimeout', 'setInterval']);

/** Properties and methods that write or parse HTML, whose elements may load from any URL. */
const HTML_WRITERS = new Set([
  'innerHTML',
  'outerHTML',
  'srcdoc',
  'insertAdjacentHTML',
  'setHTMLUnsafe',
  'createContextualFragment',
  'parseFromString',
  'write',
  'writeln',
  'open',
]);

/** HTML_WRITERS that count only on a document (`stream.write`, `window.open` are other methods). */
const DOCUMENT_WRITERS = new Set(['write', 'writeln', 'open']);

/**
 * A document, by the text of the expression: `document`, `el.ownerDocument`, `frame.contentDocument`,
 * `Document.prototype`, `document.open()`.
 */
const DOCUMENT_TEXT = /(document|Document\.prototype)(\.open\(\))?$/i;

const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

/** Members that hand a function or class on instead of calling it. */
const FUNCTION_BINDERS = new Set(['bind', 'call', 'apply', 'prototype']);

const WORKER_GLOBALS = new Set(['Worker', 'SharedWorker', 'importScripts', 'serviceWorker']);

const WEBPACK_LOADERS = new Set(['__webpack_require__', '__non_webpack_require__']);

const NETWORK_MODULES: RegExp[] = [
  /^(node:)?(http|https|http2|net|tls|dgram|dns)(\/|$)/,
  /^(axios|undici|node-fetch|cross-fetch|isomorphic-fetch|ky|got|ws|isomorphic-ws|socket\.io-client)(\/|$)/,
  /^(ethers|viem|web3|wagmi)(\/|$)/,
  /^@wagmi\//,
  /^@breeztech\//,
  /^@(reown|walletconnect)\//,
];

/**
 * Value imports the wallet code may use, by module. Type-only imports are free. Modules of this app are named by their
 * path below `src/` without extension; a module of the wallet folder itself is free when it is a wallet file. Every
 * other import of `@dfx.swiss/core`, `@dfx.swiss/react` or of this app outside the wallet folder fails: the app's
 * contexts and hooks wrap the DFX API (for example `hooks/blockchain-balance.hook` loads balances through `useBlockchain`).
 */
const ALLOWED_IMPORTS: Record<string, Set<string>> = {
  // WalletApi itself only in wallet-client.ts (FILE_EXCEPTIONS); as a type it is free like every type-only import.
  // The typed network checks of DFXswiss/packages#398: pure functions of wallet-api's config answer (`networks`), no
  // request; the wallet reads which network wallet-api offers only through them. WALLET_NETWORK_IDS is the list of all
  // of them, a constant: the wallet derives the test networks from it (testAssetNetworks) instead of a list of its own.
  // The list of the EVM ids among them is allowed per file only (FILE_EXCEPTIONS).
  '@dfx.swiss/core': new Set([
    'ApiException',
    'WALLET_NETWORK_IDS',
    'isWalletNetworkEnabled',
    'isWalletNetworkId',
    'walletNetworkAvailability',
  ]),
  '@dfx.swiss/react': new Set(['useWalletApi', 'Blockchain']),
  // Not the whole package: it also exports its own data paths (EsploraClient, DfxData, PricePolicy, Blocklists,
  // PasskeyAuth, Spark), which are known violations in DFXswiss/packages.
  '@dfx.swiss/wallet': new Set([
    'checkPasskeyPlatform',
    'openInSystemBrowser',
    'passkeyDiagnostic',
    'LoginAutoSigner',
    'LoginMessageMismatchError',
    'RP_IDS',
    // Imported seeds (M-03 part B): pure local checks of recovery words and names (the SDK's rules, not copies), the
    // list of script types and the import limit; no connection.
    'IMPORT_SCRIPT_TYPES',
    'IMPORT_SEND_SCAN',
    'MAX_IMPORTED_WALLETS',
    'normalizeImportMnemonic',
    'normalizeImportName',
    'suggestBip39Words',
    // The voluntary recovery-word self-check (gap analysis M-22): pure functions on the word list on the device, no
    // network and no storage.
    'checkRecoveryWord',
    'pickRecoveryChallenge',
    'RECOVERY_CHALLENGE_SIZE',
    'recoveryWordOptions',
    // Pure and offline: public watch-only data of the unlocked key ring (M-04, packages#296).
    'bitcoinAccountDescriptor',
    'bitcoinSegwitAccountKey',
    // A pure check of a text on this device (is it a key or recovery words?): no data, no connection.
    'looksLikePlaintextSecret',
    // The password rule of a new wallet password (minimum length), checked on the device; no request.
    'checkNewPassword',
    'PASSWORD_MIN_LENGTH',
    // The address rule of an e-mail account (wallet-api feature emailPasswordLogin), checked on the device: a pure function, no request.
    'normalizeEmail',
    // Add wallet: what a pasted, typed or scanned text is (addresses, extended public key, descriptor, private key,
    // recovery words) and its preview, recognised on this device by pure functions; no data, no connection, no storage.
    // A secret it recognises stays in memory; the preview never holds it.
    'recognizeWalletImport',
    'importPreview',
    // The recipient of a send (passkey-send-recipient): the output script of an address on the wallet's network, the
    // SDK's own decoding of the checksum and the network prefix on this device; no data, no connection, no storage.
    'bitcoinOutputScript',
    // The wallet's own Lightning address: the address domain the package pins per environment (a constant table, like
    // RP_IDS) and the name it derives from the Spark identity on this device; no data, no connection, no storage. The
    // address itself comes only from wallet-api through WalletApi.
    'LIGHTNING_ADDRESS_DOMAINS',
    'lightningAddressOf',
    // The 2-of-3 wallets of own keys: their descriptor and its checksum read and written on this device, the receive
    // address derived from it and returned only when wallet-api names the same one, and the two signatures of the open key
    // ring for them (the proof for wallet-api and one of a payment); no connection, no storage.
    'MultisigWallet',
    'walletReceiveAddress',
    'KeyRingMultisigSigner',
    'signMultisigKeyProof',
  ]),
  'contexts/settings.context': new Set(['useSettingsContext']), // translation and locale
  // The app's scroll container (a wallet page opens at the top); a DOM ref, no request and no DFX API data.
  'contexts/layout.context': new Set(['useLayoutContext']),
  'hooks/navigation.hook': new Set(['useNavigation']),
  'hooks/clipboard.hook': new Set(['useClipboard']),
  'components/payment/qr-code': new Set(['QrBasic']),
  'components/home/connect-shared': new Set(['ConnectProps']),
  // The screen, the cards, the check mark and the clock the wallet's payments share with Buy and Sell: they only show
  // what they are given, no request and no DFX API data.
  'components/home/wallet-trade-kit/fit-screen': new Set(['FitScreen']),
  'components/home/wallet-trade-kit/trade-icons': new Set(['CheckIcon', 'ClockIcon']),
  'components/home/wallet-trade-kit/trade-parts': new Set([
    'AmountCard',
    'CardArrow',
    'CardNote',
    'FixedUnit',
    'Segment',
  ]),
  'config/api': new Set(['Api']),
  // The QR value of the wallet's Lightning address on Receive (Lnurl.addressToPaymentLink): pure bech32 encoding of
  // `https://<domain>/.well-known/lnurlp/<name>` into the app's own `/pl?lightning=` link; no request, no storage.
  'util/lnurl': new Set(['Lnurl']),
  // The build-time feature switches of src/config/features/ and the name of the file the build chose (for the runtime
  // switch-offs of passkey-opening.ts, passkey-login-start.ts and passkey-network-mode.ts and the settings entry of
  // walletSupport in passkey-support-switch.ts, read only in a development build or a build of test.json, for the hosted
  // test chain of passkey-network-mode.ts, and for the Bitcoin Onchain label of a local chain in passkey-desk.tsx); it
  // reads no wallet data and calls no service.
  'config/feature-flags': new Set(['FeatureFlags', 'FEATURE_ENVIRONMENT']),
  // The one stream of wallet-api's event route GET <api>/v1/wallet/events (switch walletLiveUpdates): fetch with a
  // ReadableStream, because EventSource cannot send the session token in a header. It takes no URL, reaches only that
  // route and hands the wallet only event names and data; until WalletApi of @dfx.swiss/core offers the stream.
  'util/wallet-event-stream': new Set(['openWalletEventStream', 'WalletStreamRefused']),
  // The module of the Waystone network of the main wallet (wallet-api switch waystoneRegtest, DEV only): it opens the
  // wallet's triple Waystone wallet of @dfx.swiss/wallet (WaystoneTripleWallet, the only identity since the hard cut)
  // with only the four wallet-api calls of the session the wallet passes (address, account, prepare, submit; no faucet),
  // keeps it off LOC, STG and PRD and never falls back to another key. No offline demo. It calls no service itself
  // (checked below); `waystoneGrantRetired` only reads the account answer the wallet already has.
  'util/waystone-wallet': new Set([
    'WAYSTONE_FEATURE',
    'waystoneEnvironmentAllowed',
    'openWaystoneWallet',
    'waystoneBalance',
    'waystoneExplorerLink',
    'waystoneGrantRetired',
    'waystoneIncoming',
    'waystoneMode',
    'waystoneWelcomeGrant',
    'WAYSTONE_DESTINATION',
    'WAYSTONE_MIN_SATS',
  ]),
  // The device transport of the hardware wallets (src/hardware/, checked below by HARDWARE_PACKAGES): its signers open
  // the browser's connection to a Ledger, Trezor or BitBox02 and read no wallet data. Only these names, and only the
  // device transport: wallet data still comes from wallet-api alone.
  'hardware/device-transport': new Set([
    'openDeviceTransport',
    'openMultisigTransport',
    'closeDeviceTransport',
    'deviceError',
    'DeviceTransportError',
    'DEVICE_ERROR_TEXT',
  ]),
  // The check that only a public account key with its origin goes to wallet-api.
  'hardware/hardware-signer': new Set(['accountKey']),
  // The connection to a BitBox02 as one key of a 2-of-3 wallet, and the same check for the key it adds.
  'hardware/multisig-transport': new Set([
    'openMultisigTransport',
    'closeMultisigTransport',
    'multisigAccountKey',
    'MultisigDeviceSigner',
    'MultisigDeviceKey',
  ]),
  'hardware/platform-support': new Set([
    'readPlatform',
    // Reads the page's own Permissions-Policy (whether Bluetooth may be used); no request.
    'documentPolicy',
    'deviceSupport',
    'HARDWARE_DEVICES',
    'DEVICE_NAMES',
    'TRANSPORT_NAME',
    'TRANSPORT_TEXT',
    'UNSUPPORTED_TEXT',
  ]),
};

/**
 * The device transport module of the hardware wallets (`src/hardware/`). It is not wallet code: it may import exactly
 * the hardware signers of @dfx.swiss/wallet (and its own files), which load their device SDK themselves and reach the
 * device over WebHID, WebUSB or Web Bluetooth, and nothing else. No file of the module uses a network global.
 */
const HARDWARE_DIR = join(__dirname, '../hardware');
const HARDWARE_PACKAGES = new Set([
  // Errors and types only; it loads no device SDK.
  '@dfx.swiss/wallet/hardware',
  '@dfx.swiss/wallet/hardware/ledger',
  '@dfx.swiss/wallet/hardware/ledger-ble',
  // Named exception of the wallet client rule (CONTRIBUTING.md, "Wallet client rule"), for this module only: Trezor
  // Connect, which this signer loads, runs every call in Trezor Suite and makes its own backend calls for the device
  // flow. The wallet files may not import it (ALLOWED_IMPORTS has no name of it), and wallet data still comes only from
  // wallet-api.
  '@dfx.swiss/wallet/hardware/trezor',
  '@dfx.swiss/wallet/hardware/bitbox02',
]);

/**
 * `@dfx.swiss/core`, `@dfx.swiss/react` and `@dfx.swiss/wallet`, also through a subpath (`@dfx.swiss/react/dist/index`):
 * a subpath counts as its package, with the same allowed names.
 */
const GOVERNED_PACKAGE = /^(@dfx\.swiss\/(?:core|react|wallet))(\/|$)/;

/**
 * The only other npm packages the wallet code may import, by exact name. Every other package fails, also one that is
 * not a known network module: the app depends on SDKs with their own connections (alchemy-sdk, @tatumio/tatum,
 * @solana/web3.js, tronweb, ...). A package added here needs the same review as a change of the rule.
 */
// `jsqr` (only in passkey-qr-decoder.ts, the QR reader of the wallet import and the send page, where the browser has no
// BarcodeDetector that reads QR codes): a pure decoding function over the pixels of one camera frame, without
// dependencies and without any connection.
const ALLOWED_PACKAGES = new Set(['react', 'react-router-dom', 'bignumber.js', '@dfx.swiss/react-components', 'jsqr']);

/**
 * Per file: imports beyond ALLOWED_IMPORTS. `wallet-client.ts` builds the one WalletApi (with its DfxHttpClient on the
 * versioned API URL, checked below). `passkey-dfx-account.ts` is the named exception above: only the DFX login for buy
 * and sell, with the DFX session contexts and the app's wallet context for it, and `useApi` for the history credential
 * and the order of a swap at that login (DFX_API_CALLS below names every request). These names stay in their file: they may
 * not be re-exported, and in the file they may only be called, constructed or have a member read.
 */
/**
 * Per file: network globals it may use, by their bare name only (not through `window` or `globalThis`). The one entry
 * is the device's own request of scan to pay (owner decision D1 of 17.12., the second exception to rule 8 of
 * wallet-api's REVIEW.md): `passkey-lnurl-direct.ts` sends the one GET of the direct check with `fetch`, to the URL
 * the wallet package chose from its own host list and the scanned text.
 */
const GLOBAL_EXCEPTIONS: Record<string, Set<string>> = {
  'passkey-lnurl-direct.ts': new Set(['fetch']),
};

const FILE_EXCEPTIONS: Record<string, Record<string, Set<string>>> = {
  'wallet-client.ts': {
    // isConfirmationKeyMissing: a pure check of wallet-api's refusal 409 ConfirmationKeyMissing; no request.
    '@dfx.swiss/core': new Set(['DfxHttpClient', 'WalletApi', 'isConfirmationKeyMissing']),
    // The wallet's own objects on that WalletApi: sign-in, passkey ceremonies, their cache and its RP ID, Bitcoin sending, and the
    // password wallet of a passkey without PRF (its seed as a ciphertext on wallet-api), and the device store (IndexedDB,
    // no request) where that wallet's non-extractable data key stays for at most seven days. KeyRing derives the keys of
    // the words a reload kept (passkey-reload.ts), on the device and without a request, as the sign-in derives them.
    '@dfx.swiss/wallet': new Set([
      'BitcoinSend',
      // The send of a 2-of-3 wallet of own keys, on the same WalletApi.
      'MultisigSend',
      'createDefaultKeyValueStore',
      'CredentialCache',
      'KeyRing',
      'PasskeyCeremonies',
      'PasswordWallet',
      'WalletApiAuth',
      'rpIdFor',
      'walletApiBitcoinNetwork',
      // Imported seeds (M-03 part B) on the same WalletApi.
      'ImportedWallets',
      // Further wallets of the account (switch walletManagement) on the same WalletApi.
      'WalletManagement',
      // The account of an e-mail address and a password (wallet-api feature emailPasswordLogin) on the same WalletApi: the login proof
      // and the password wallet's seed on the device, only wallet-api's e-mail routes and the seed route.
      'EmailPasswordWallet',
      // The payment confirmation of such an account on the same WalletApi: confirm/begin of the session, the password
      // checked against the seed's slot on the device, the challenge signed there; nothing else goes out.
      'emailPasswordConfirmer',
      // The confirmation of a Lightning send of such an account, the same way: spark/send/:id/confirm/begin of the
      // session, the password checked on the device, the challenge bound to the send signed there.
      'emailSparkSendConfirmer',
      // The payments on the EVM networks on the same WalletApi: the device checks what wallet-api prepared, signs it and
      // submits it to wallet-api; and their password confirmation in an e-mail account, as `emailPasswordConfirmer`.
      'EvmSend',
      'emailEvmConfirmer',
      // The Spark session of the device (spark family of wallet-api) on the same WalletApi: it only signs, and every request
      // of it goes to /v1/wallet/spark/* (the package keeps its own check of that). `sparkNetworkOf` reads and checks
      // the Spark network wallet-api's config names; it is pure and sends nothing.
      'SparkDeviceSession',
      'sparkNetworkOf',
      // Scan to pay of a third-party Lightning address or LNURL-pay (owner decision D2, reversed flow): the package
      // takes the pay request URL from the scanned text and the callback URL from that answer only when it passes the
      // package's host rule, and checks the answers; its only requests are the GETs of the `get`
      // this file passes (passkey-lnurl-direct.ts, the named exception), never one of its own.
      'fetchSparkLnurlPayRequest',
      'fetchSparkLnurlInvoice',
      // The sign-out removes the device's records of the Lightning payments (security review A3): it deletes entries of
      // the page's device store and calls no service.
      'forgetSparkSendRecords',
      // OpenCryptoPay: the send of the wallet on the routes of the payment. openCryptoPaySendApi and
      // openCryptoPayRecoveryApi wrap the one WalletApi of this file, openCryptoPaySendParams only builds the parameters
      // of the send; none has a connection of its own.
      'openCryptoPaySendApi',
      'openCryptoPaySendParams',
      'openCryptoPayRecoveryApi',
    ]),
  },
  // The guards of the open wallet (M-07): the idle timer and the one-tab claim. Both run only in this browser (a timer,
  // activity and visibility events, and a Web Lock of this origin) and call no service.
  'passkey-guard.ts': {
    '@dfx.swiss/wallet': new Set(['IdleLock', 'TabLock']),
  },
  // The binding of a payment to what was scanned: the package reads the scanned text on this device and compares
  // wallet-api's destination answer with it. Pure: it reads and compares only, and calls no service.
  // `decodeBolt11` and `bolt11ExpiresAt` read when the scanned invoice runs out.
  'passkey-scanned-destination.ts': {
    '@dfx.swiss/wallet': new Set(['bindSparkScannedDestination', 'decodeBolt11', 'bolt11ExpiresAt']),
  },
  // The state of the Spark wallet screen: it reads only the session it is given (built in wallet-client.ts) and
  // useWalletApi, so every datum still comes from wallet-api. Whether an incoming payment waits for leaf data is the
  // package's answer for wallet-api's code of the wallet state (`sparkStateSignError`, pure, sends nothing).
  'passkey-spark.tsx': {
    '@dfx.swiss/react': new Set(['useSparkWallet']),
    '@dfx.swiss/core': new Set(['sparkStateSignError']),
  },
  // What can be done with an unfinished Lightning payment of wallet-api's list is the package's answer for its row
  // (`sparkSendResume`: follow, take up, decline only); the function is pure and sends nothing.
  'passkey-spark-open.tsx': {
    '@dfx.swiss/core': new Set(['sparkSendResume']),
  },
  // Whether a Lightning payment that ended without a payment was too large to sign, or ended on its leaf swap, is the
  // package's answer for wallet-api's code of the send (`sparkSendSizeError`, `sparkSendSwapError`); both functions
  // are pure and send nothing.
  'passkey-spark-send.tsx': {
    '@dfx.swiss/core': new Set(['sparkSendSizeError', 'sparkSendSwapError']),
  },
  // Which ids of the config's `networks` are EVM networks (DFXswiss/packages#454): a constant list that sends nothing.
  'passkey-evm-receive.tsx': {
    '@dfx.swiss/core': new Set(['WALLET_EVM_NETWORK_IDS']),
  },
  // The same list, which testAssetNetworks takes out of all networks to get the test networks.
  'passkey-network-mode.ts': {
    '@dfx.swiss/core': new Set(['WALLET_EVM_NETWORK_IDS']),
  },
  // The device's record of an EVM payment without a known outcome and of the cancellations (CONTRIBUTING.md, "The device
  // never stores wallet data", item 4) lies in the package's IndexedDB store; the function sends nothing.
  'passkey-evm-records.ts': {
    '@dfx.swiss/wallet': new Set(['createDefaultKeyValueStore']),
  },
  'passkey-dfx-account.ts': {
    '@dfx.swiss/react': new Set(['useApi', 'useAuthContext', 'useSessionContext']),
    'contexts/wallet.context': new Set(['WalletType', 'useWalletContext']),
    // The Spark address the DFX login knows the wallet by: a pure encoding of its public identity key, no connection.
    '@dfx.swiss/wallet': new Set(['encodeSparkAddress']),
    // The same DFX login, for a wallet DFX does not know: whether the signed-in DFX account may take its address, and
    // whether DFX knows it (GET auth/signMessage and POST auth/addressStatus of the DFX API). No wallet data.
    'hooks/login-address.hook': new Set(['useLoginAddress']),
    'util/login-address.util': new Set(['AddToAccountRefused']),
  },
};

const WALLET_FOLDER = 'components/home/wallet';

/**
 * A module of the wallet folder (its path below the folder, without extension) is a wallet file when its first path
 * segment is `passkey-*`, `wallet-client` or `connect-passkey`: a file of that name, or anything in a folder of that
 * name. walletFiles() checks every one of them, whatever its extension, so an import of a wallet file is always an
 * import of checked code.
 */
function isWalletFile(module: string): boolean {
  // The name up to its first dot: `wallet-client.web.ts`, which webpack and Jest resolve before `wallet-client.ts`, is a
  // wallet file as well.
  const first = module.split('/')[0].split('.')[0];
  return /^passkey-/.test(first) || first === 'wallet-client' || first === 'connect-passkey';
}

/**
 * The module an import names, as checked here: a governed package (a subpath maps to its package), `wallet:<path>`, an
 * app path, or `package:<name>` for any other npm package. `fromFile` is the importing file below the wallet folder; a
 * relative import is resolved from its folder.
 */
export function governedModule(specifier: string, fromFile = 'a.ts'): string {
  const governed = GOVERNED_PACKAGE.exec(specifier);
  if (governed) return governed[1];
  if (!specifier.startsWith('.') && !specifier.startsWith('src/')) return `package:${specifier}`;
  const path = specifier.startsWith('src/')
    ? posix.normalize(specifier.slice('src/'.length))
    : posix.normalize(posix.join(WALLET_FOLDER, posix.dirname(fromFile), specifier));
  const module = path.replace(/\.(tsx?|jsx?|mjs|cjs)$/, '').replace(/\/index$/, '');
  if (module.startsWith(`${WALLET_FOLDER}/`)) return `wallet:${module.slice(WALLET_FOLDER.length + 1)}`;
  return module;
}

const SOURCE_FILE = /\.(tsx?|jsx?|mjs|cjs)$/;

/** Every source file of the wallet code, also in subfolders of a wallet name and whatever its script extension. */
export function walletFiles(directory = WALLET_DIR): string[] {
  return walletEntries(directory).sources;
}

/**
 * Entries with a wallet name the check cannot read, so they must not exist: a file that is not a source file, every
 * such file in a wallet subfolder (a `package.json` there can redirect an import of the folder, and webpack resolves
 * `.json` and `.wasm` without the extension being written), and a symbolic link (webpack resolves imports from its
 * target, the check would from the link).
 */
export function walletNonSourceFiles(directory = WALLET_DIR): string[] {
  return walletEntries(directory).others;
}

function walletEntries(directory: string, prefix = ''): { sources: string[]; others: string[] } {
  const result = { sources: [] as string[], others: [] as string[] };
  for (const entry of readdirSync(directory)) {
    const name = `${prefix}${entry}`;
    if (!prefix && !isWalletFile(name.replace(SOURCE_FILE, ''))) continue;
    const stat = lstatSync(join(directory, entry));
    if (stat.isSymbolicLink()) {
      result.others.push(name);
    } else if (stat.isDirectory()) {
      const inner = walletEntries(join(directory, entry), `${name}/`);
      result.sources.push(...inner.sources);
      result.others.push(...inner.others);
    } else if (SOURCE_FILE.test(entry) && !entry.endsWith('.d.ts')) {
      result.sources.push(name);
    } else {
      result.others.push(name);
    }
  }
  return result;
}

/** The parser of a file by its extension: JSX also in `.js`, as Create React App builds it. */
function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.ts')) return ts.ScriptKind.TS;
  return ts.ScriptKind.JSX;
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

/** The built-in names of the global object (and its `navigator`). */
const GLOBAL_OWNERS = ['globalThis', 'window', 'self', 'navigator', 'global', 'top', 'parent', 'frames', 'opener'];

const LOGICAL_OPERATORS = new Set([
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

/** The text of a property key that is written out (`fetch`, `'fetch'`, `['fetch']`), or undefined when computed. */
function staticKey(key: ts.Node): string | undefined {
  // `[name]` is a variable; only a literal inside brackets is written out.
  const literal = ts.isComputedPropertyName(key) ? key.expression : undefined;
  if (literal) return ts.isStringLiteralLike(literal) || ts.isNumericLiteral(literal) ? literal.text : undefined;
  return ts.isIdentifier(key) || ts.isStringLiteralLike(key) || ts.isNumericLiteral(key) ? key.text : undefined;
}

/**
 * The global object `expression` is (through parentheses, casts, `!` and `satisfies`), also reached through another one
 * (`window.navigator`, `globalThis['window']`, a frame `window[0]` or `window['0']`, the `defaultView` of any document,
 * `(0, window)`, `ok ? window : self`), or undefined.
 */
function globalOwner(expression: ts.Expression): string | undefined {
  const owner = unwrap(expression);
  if (ts.isIdentifier(owner)) return GLOBAL_OWNERS.includes(owner.text) ? owner.text : undefined;
  if (ts.isBinaryExpression(owner) && owner.operatorToken.kind === ts.SyntaxKind.CommaToken) {
    return globalOwner(owner.right);
  }
  if (ts.isBinaryExpression(owner) && LOGICAL_OPERATORS.has(owner.operatorToken.kind)) {
    return globalOwner(owner.left) ?? globalOwner(owner.right);
  }
  if (ts.isConditionalExpression(owner)) return globalOwner(owner.whenTrue) ?? globalOwner(owner.whenFalse);
  if (ts.isPropertyAccessExpression(owner)) {
    const name = owner.name.text;
    // `document.defaultView`, `window.document.defaultView`, `el.ownerDocument.defaultView`: a document's window.
    if (name === 'defaultView') return `${unwrap(owner.expression).getText()}.defaultView`;
    const outer = GLOBAL_OWNERS.includes(name) ? globalOwner(owner.expression) : undefined;
    return outer ? `${outer}.${name}` : undefined;
  }
  if (ts.isElementAccessExpression(owner)) {
    const key = owner.argumentExpression;
    const outer = globalOwner(owner.expression);
    const name = staticKey(key);
    if (outer && name !== undefined && /^\d+$/.test(name)) return `${outer}[${name}]`;
    if (name === 'defaultView') return `${unwrap(owner.expression).getText()}.defaultView`;
    return outer && name && GLOBAL_OWNERS.includes(name) ? `${outer}.${name}` : undefined;
  }
  return undefined;
}

/**
 * The global object a destructuring pattern reads from: its initializer, the matching element of an array initializer,
 * the elements of an array a `for … of` iterates, or a global object one level up (`{ navigator: { sendBeacon } }`).
 */
function destructuredOwner(pattern: ts.BindingPattern): string | undefined {
  const parent = pattern.parent;
  if (
    (ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent)) &&
    parent.initializer
  ) {
    const owner = globalOwner(parent.initializer);
    if (owner) return owner;
  }
  if (ts.isBindingElement(parent)) {
    const outerPattern = parent.parent;
    if (ts.isObjectBindingPattern(outerPattern)) {
      const outer = destructuredOwner(outerPattern);
      const key = staticKey(parent.propertyName ?? parent.name);
      return outer && key && GLOBAL_OWNERS.includes(key) ? `${outer}.${key}` : undefined;
    }
    const declaration = outerPattern.parent;
    const index = outerPattern.elements.indexOf(parent);
    if ((ts.isVariableDeclaration(declaration) || ts.isParameter(declaration)) && declaration.initializer) {
      const array = unwrap(declaration.initializer);
      if (ts.isArrayLiteralExpression(array) && array.elements[index]) return globalOwner(array.elements[index]);
    }
    return undefined;
  }
  if (ts.isVariableDeclaration(parent) && ts.isVariableDeclarationList(parent.parent)) {
    const loop = parent.parent.parent;
    if (loop && ts.isForOfStatement(loop)) {
      const iterated = unwrap(loop.expression);
      if (ts.isArrayLiteralExpression(iterated)) {
        return iterated.elements.map((element) => globalOwner(element)).find((owner) => owner !== undefined);
      }
    }
  }
  return undefined;
}

/** Elements that load a document, a script or a plugin from their URL. */
const LOADING_ELEMENTS = new Set([
  'script',
  'iframe',
  'frame',
  'object',
  'embed',
  'link',
  'portal',
  'form',
  'base',
  'meta', // `<meta httpEquiv="refresh">` navigates to its URL
]);

/** Elements that fetch their `src` (or `poster`, `srcset`, `data`) when it is set. */
const MEDIA_ELEMENTS = new Set(['img', 'audio', 'video', 'source', 'track', 'input', 'image', 'feImage']);

function srcsetUrls(value: string): string[] {
  const urls: string[] = [];
  let position = 0;

  while (position < value.length) {
    while (position < value.length && /[\t\n\f\r ,]/.test(value[position])) position++;
    if (position === value.length) break;

    const urlStart = position;
    while (position < value.length && !/[\t\n\f\r ]/.test(value[position])) position++;
    const url = value.slice(urlStart, position);
    if (url.endsWith(',')) {
      urls.push(url.replace(/,+$/, ''));
      continue;
    }
    urls.push(url);

    let inParentheses = false;
    while (position < value.length) {
      if (value[position] === '(') inParentheses = true;
      if (value[position] === ')') inParentheses = false;
      if (value[position++] === ',' && !inParentheses) break;
    }
  }

  return urls;
}

/**
 * A URL that stays in the app is an app path, a fragment, or inline data. `/` followed by `\` or whitespace is not
 * one: browsers read `/\host` like `//host`. A `srcset` (`list`) stays in the app only when every candidate does;
 * browsers read its candidates so a comma inside a `data:` URL does not split one. Every other attribute is one URL,
 * commas included.
 */
function isLocalUrl(value: string, list = false): boolean {
  return (list ? srcsetUrls(value) : [value])
    .map((candidate) => candidate.trim())
    .every((candidate) => /^(\/(?![/\\\s])|\.\.?\/|data:|blob:|#)/.test(candidate));
}

function isGlobalReference(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  // `const { fetch: f } = source`: the property name, reported with its owner when the source is a global object.
  if (ts.isBindingElement(parent) && parent.propertyName === node) return false;
  if (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isBindingElement(parent) ||
      ts.isJsxAttribute(parent) ||
      ts.isImportClause(parent) ||
      ts.isNamespaceImport(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isInterfaceDeclaration(parent) ||
      ts.isEnumDeclaration(parent) ||
      ts.isTypeParameterDeclaration(parent)) &&
    parent.name === node
  ) {
    return false;
  }
  // `import { Image } from 'x'` names an export of another module; the import itself is checked against the lists.
  if (ts.isImportSpecifier(parent)) return false;
  return !(ts.isTypeReferenceNode(parent) || ts.isTypeQueryNode(parent) || ts.isQualifiedName(parent));
}

export function findViolations(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const violations: string[] = [];
  const report = (node: ts.Node, finding: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.push(`${file}:${line + 1}: ${finding}`);
  };
  const exceptions = FILE_EXCEPTIONS[file] ?? {};
  // Local names this file imported through FILE_EXCEPTIONS: they must not be passed on to other wallet files.
  const exceptionNames = new Set<string>();
  // `names` are the imported value names; 'all' is a default, namespace or `export *`; 'runtime' an import() or require.
  // `reexport`: an `export … from`, which passes the names on and so gets no per-file exception.
  const checkImport = (
    node: ts.Node,
    specifier: ts.Expression | undefined,
    names: string[] | 'all' | 'runtime',
    reexport = false,
  ) => {
    if (!specifier || !ts.isStringLiteralLike(specifier)) {
      // Only import() and require take an expression; a computed name (a variable, a template with `${}`) could load
      // any module, and webpack bundles it as a context module. It cannot be checked, so it fails.
      report(node, 'loads a computed module');
      return;
    }
    if (NETWORK_MODULES.some((pattern) => pattern.test(specifier.text))) {
      report(node, `imports '${specifier.text}', which opens its own connections`);
      return;
    }
    const module = governedModule(specifier.text, file);
    if (module.startsWith('package:')) {
      if (!ALLOWED_PACKAGES.has(specifier.text)) {
        report(node, `imports '${specifier.text}', which is not an allowed package for the wallet`);
      }
      return;
    }
    if (module.startsWith('wallet:')) {
      // A wallet name always resolves to a checked file: walletNonSourceFiles() must be empty, so `./passkey-x.json`
      // has nothing to load but a source file, and `./passkey-balance.hook` or `./wallet-client.web` are source files.
      if (!isWalletFile(module.slice('wallet:'.length))) {
        report(node, `imports '${specifier.text}' from the wallet folder, which is not a wallet file`);
      }
      return;
    }
    if (names === 'runtime') {
      report(node, `loads '${specifier.text}' at runtime, outside the allowed imports`);
      return;
    }
    const allowed = new Set([...(ALLOWED_IMPORTS[module] ?? []), ...((!reexport && exceptions[module]) || [])]);
    if (allowed.size === 0) {
      report(node, `imports '${specifier.text}', which is not an allowed module for the wallet`);
      return;
    }
    if (names === 'all') {
      report(node, `imports all of '${specifier.text}', not only its allowed names`);
      return;
    }
    names
      .filter((name) => !allowed.has(name))
      .forEach((name) => report(node, `uses ${name} of '${specifier.text}', not wallet-api`));
  };

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      if (!clause) {
        checkImport(node, node.moduleSpecifier, 'all'); // side-effect import
      } else if (!clause.isTypeOnly) {
        const bindings = clause.namedBindings;
        if (clause.name || (bindings && ts.isNamespaceImport(bindings))) {
          checkImport(node, node.moduleSpecifier, 'all');
        }
        // `import { type A, type B } from 'x'` loads nothing at runtime, like `import type`; `import {} from 'x'` does.
        const allTypes =
          bindings &&
          ts.isNamedImports(bindings) &&
          bindings.elements.length > 0 &&
          bindings.elements.every((element) => element.isTypeOnly);
        if (bindings && ts.isNamedImports(bindings) && !allTypes) {
          checkImport(
            node,
            node.moduleSpecifier,
            bindings.elements
              .filter((element) => !element.isTypeOnly)
              .map((element) => (element.propertyName ?? element.name).text),
          );
          if (ts.isStringLiteralLike(node.moduleSpecifier)) {
            const module = governedModule(node.moduleSpecifier.text, file);
            bindings.elements
              .filter(
                (element) =>
                  !element.isTypeOnly && exceptions[module]?.has((element.propertyName ?? element.name).text),
              )
              .forEach((element) => exceptionNames.add(element.name.text));
          }
        }
      }
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      // `import x = require('axios')`
      if (!node.isTypeOnly) checkImport(node, node.moduleReference.expression, 'all');
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      !node.isTypeOnly &&
      // `export { type A } from 'x'` loads nothing at runtime.
      !(
        node.exportClause &&
        ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.length > 0 &&
        node.exportClause.elements.every((element) => element.isTypeOnly)
      )
    ) {
      const clause = node.exportClause;
      checkImport(
        node,
        node.moduleSpecifier,
        clause && ts.isNamedExports(clause)
          ? clause.elements
              .filter((element) => !element.isTypeOnly)
              .map((element) => (element.propertyName ?? element.name).text)
          : 'all',
        true,
      );
    } else if (ts.isCallExpression(node)) {
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if (isRequire || node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        checkImport(node, node.arguments[0], 'runtime');
      }
    }
    // A name imported through FILE_EXCEPTIONS stays in its file: it may only be called, constructed, have a member read
    // (`new DfxHttpClient(…)`, `useWalletContext()`, `WalletType.PASSKEY`) or stand right of `instanceof`. Any other
    // use could pass it on (`export { X }`, `export default X`, `const Y = X`, `{ X }`, `return X`, `X.bind(…)`).
    if (
      ts.isIdentifier(node) &&
      exceptionNames.has(node.text) &&
      !ts.isImportSpecifier(node.parent) &&
      (isGlobalReference(node) || ts.isExportSpecifier(node.parent) || ts.isShorthandPropertyAssignment(node.parent))
    ) {
      const parent = node.parent;
      const used =
        ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === node) ||
        (ts.isPropertyAccessExpression(parent) &&
          parent.expression === node &&
          !FUNCTION_BINDERS.has(parent.name.text)) ||
        (ts.isBinaryExpression(parent) &&
          parent.right === node &&
          parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword);
      if (!used) report(node, `passes on ${node.text}, an exception of this file only`);
    }
    // `require` other than called directly (`require.context(...)`, `const r = require`) loads modules unchecked.
    if (ts.isIdentifier(node) && node.text === 'require' && isGlobalReference(node)) {
      const parent = node.parent;
      if (!(ts.isCallExpression(parent) && parent.expression === node)) {
        report(node, 'uses require other than as a direct call');
      }
    }
    // `import.meta.webpackContext(...)`, `new URL('./x', import.meta.url)` for a worker: module loading the check
    // cannot follow.
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
      report(node, 'uses import.meta');
    }
    // `module.require('axios')` and webpack's own runtime (`__webpack_require__`, `__webpack_modules__`,
    // `self.webpackChunk…`) reach any module of the bundle.
    if (
      ts.isIdentifier(node) &&
      (WEBPACK_LOADERS.has(node.text) || node.text.startsWith('__webpack_')) &&
      isGlobalReference(node)
    ) {
      report(node, `uses ${node.text}, which loads modules the check does not see`);
    }
    if (ts.isPropertyAccessExpression(node) && node.name.text.startsWith('webpackChunk')) {
      report(node, `uses ${node.name.text}, which loads modules the check does not see`);
    }
    // HTML written as a string: its elements load from whatever URL the string carries.
    // In any use, not only as an assignment or a call: `[el.innerHTML] = [h]`, `el.insertAdjacentHTML.call(el, …)`,
    // `{ dangerouslySetInnerHTML: … }` spread into JSX or passed to createElement.
    const htmlWriter = (name: string | undefined, owner: ts.Expression | undefined) => {
      if (!name || !HTML_WRITERS.has(name)) return false;
      // `stream.write(…)` is not the document: `write`, `writeln` and `open` count only on a document.
      if (!DOCUMENT_WRITERS.has(name)) return true;
      return !!owner && DOCUMENT_TEXT.test(unwrap(owner).getText(source));
    };
    if (ts.isPropertyAccessExpression(node) && htmlWriter(node.name.text, node.expression)) {
      report(node, `writes HTML with ${node.name.text}, whose elements may load from any URL`);
    }
    if (ts.isElementAccessExpression(node)) {
      const key = staticKey(node.argumentExpression);
      if (key && htmlWriter(key, node.expression)) {
        report(node, `writes HTML with ${key}, whose elements may load from any URL`);
      }
    }
    if (
      (ts.isIdentifier(node) || ts.isStringLiteral(node)) &&
      node.text === 'dangerouslySetInnerHTML' &&
      !ts.isPropertyAccessExpression(node.parent)
    ) {
      report(node, 'writes HTML with dangerouslySetInnerHTML, whose elements may load from any URL');
    }
    // Spreading a global object copies its properties: `const g = { ...window }`.
    if (ts.isSpreadAssignment(node)) {
      const owner = globalOwner(node.expression);
      if (owner) report(node, `copies the properties of ${owner}`);
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'require' &&
      ts.isIdentifier(unwrap(node.expression)) &&
      (unwrap(node.expression) as ts.Identifier).text === 'module'
    ) {
      report(node, 'uses module.require, which loads modules the check does not see');
    }
    if (ts.isIdentifier(node) && WORKER_GLOBALS.has(node.text) && isGlobalReference(node)) {
      report(node, `starts a worker with ${node.text}, whose code the check does not see`);
    }
    if (
      ts.isIdentifier(node) &&
      NETWORK_GLOBALS.has(node.text) &&
      isGlobalReference(node) &&
      !GLOBAL_EXCEPTIONS[file]?.has(node.text)
    ) {
      report(node, `uses the network global ${node.text}`);
    }
    if (ts.isPropertyAccessExpression(node)) {
      // `globalThis.fetch`, `window.navigator.sendBeacon`, `new window.Worker(u)`, `navigator.serviceWorker`.
      const owner = globalOwner(node.expression);
      if (owner && NETWORK_GLOBALS.has(node.name.text)) {
        report(node, `uses the network global ${owner}.${node.name.text}`);
      }
      if (owner && CODE_GLOBALS.has(node.name.text)) {
        report(node, `runs code from a string with ${owner}.${node.name.text}`);
      }
      if (owner && WORKER_GLOBALS.has(node.name.text)) {
        report(node, `starts a worker with ${owner}.${node.name.text}, whose code the check does not see`);
      }
    }
    if (ts.isElementAccessExpression(node)) {
      // `window['fetch']`; a computed key could name any global.
      const owner = globalOwner(node.expression);
      const key = node.argumentExpression;
      if (owner && ts.isStringLiteralLike(key)) {
        if (NETWORK_GLOBALS.has(key.text)) report(node, `uses the network global ${owner}.${key.text}`);
        if (CODE_GLOBALS.has(key.text)) report(node, `runs code from a string with ${owner}.${key.text}`);
        if (WORKER_GLOBALS.has(key.text)) {
          report(node, `starts a worker with ${owner}.${key.text}, whose code the check does not see`);
        }
      } else if (owner && !ts.isNumericLiteral(key)) {
        report(node, `reads a computed property of ${owner}`);
      }
    }
    // Reading properties of a global object by destructuring, also nested, as a parameter default, in a `for … of`
    // and in an assignment.
    const checkDestructured = (owner: string, element: ts.Node, key: ts.Node | undefined, rest: boolean) => {
      const name = key && staticKey(key);
      if (rest) report(element, `copies the properties of ${owner}`);
      else if (name === undefined) report(element, `reads a computed property of ${owner}`);
      else if (NETWORK_GLOBALS.has(name)) report(element, `uses the network global ${owner}.${name}`);
      else if (CODE_GLOBALS.has(name)) report(element, `runs code from a string with ${owner}.${name}`);
      else if (WORKER_GLOBALS.has(name)) {
        report(element, `starts a worker with ${owner}.${name}, whose code the check does not see`);
      }
    };
    if (ts.isObjectBindingPattern(node)) {
      const owner = destructuredOwner(node);
      if (owner) {
        node.elements.forEach((element) =>
          checkDestructured(owner, element, element.propertyName ?? element.name, Boolean(element.dotDotDotToken)),
        );
      }
    }
    // In an assignment, also nested (`({ navigator: { sendBeacon: s } } = window)`) and element by element
    // (`[{ fetch: f }] = [window]`).
    const checkPattern = (pattern: ts.ObjectLiteralExpression, owner: string) => {
      pattern.properties.forEach((property) => {
        checkDestructured(owner, property, property.name, ts.isSpreadAssignment(property));
        const key = property.name && staticKey(property.name);
        const inner = ts.isPropertyAssignment(property) ? unwrap(property.initializer) : undefined;
        if (inner && key && GLOBAL_OWNERS.includes(key) && ts.isObjectLiteralExpression(inner)) {
          checkPattern(inner, `${owner}.${key}`);
        }
      });
    };
    const checkAssigned = (target: ts.Expression, value: ts.Expression) => {
      const left = unwrap(target);
      const right = unwrap(value);
      if (ts.isArrayLiteralExpression(left) && ts.isArrayLiteralExpression(right)) {
        left.elements.forEach((element, index) => {
          if (right.elements[index]) checkAssigned(element, right.elements[index]);
        });
        return;
      }
      const owner = globalOwner(right);
      if (owner && ts.isObjectLiteralExpression(left)) checkPattern(left, owner);
    };
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      checkAssigned(node.left, node.right);
    }
    // Code from a string runs unchecked: `eval` and `Function` in any use (`(0, eval)(…)`, `const F = Function`), also
    // reached as a constructor (`(() => 0).constructor('…')`), and a timer given a string, also through a global object
    // (`window.setTimeout('…')`); a timer other than called directly (`setTimeout.call(w, '…')`) fails.
    if (ts.isIdentifier(node) && CODE_GLOBALS.has(node.text) && isGlobalReference(node)) {
      const parent = node.parent;
      const instanceOf =
        ts.isBinaryExpression(parent) &&
        parent.right === node &&
        parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword;
      if (!instanceOf) report(node, `runs code from a string with ${node.text}`);
    }
    const memberName = (member: ts.Node) =>
      ts.isPropertyAccessExpression(member)
        ? member.name.text
        : ts.isElementAccessExpression(member)
          ? staticKey(member.argumentExpression)
          : undefined;
    // A `constructor` in any use except reading its name or comparing it (`x.constructor.name`,
    // `x.constructor === Y`), also destructured (`const { constructor: F } = f`).
    const destructuredConstructor =
      ts.isBindingElement(node) && staticKey(node.propertyName ?? node.name) === 'constructor';
    if (memberName(node) === 'constructor' || destructuredConstructor) {
      const parent = node.parent;
      const reads =
        !destructuredConstructor &&
        ((ts.isPropertyAccessExpression(parent) && parent.expression === node && parent.name.text === 'name') ||
          (ts.isBinaryExpression(parent) && COMPARISONS.has(parent.operatorToken.kind)));
      if (!reads) report(node, 'uses a constructor, which may be Function and run code from a string');
    }
    const timerOf = (expression: ts.Expression) => {
      const callee = unwrap(expression);
      if (ts.isIdentifier(callee)) return isGlobalReference(callee) ? callee.text : undefined;
      if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
        return globalOwner(callee.expression) ? memberName(callee) : undefined;
      }
      return undefined;
    };
    const referenced =
      ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
        ? timerOf(node)
        : undefined;
    if (referenced && TIMER_GLOBALS.has(referenced)) {
      let outer: ts.Node = node;
      while (ts.isParenthesizedExpression(outer.parent) || ts.isNonNullExpression(outer.parent)) outer = outer.parent;
      const parent = outer.parent;
      if (!(ts.isCallExpression(parent) && parent.expression === outer)) {
        report(node, `uses ${referenced} other than as a direct call`);
      }
    }
    if (ts.isCallExpression(node) && node.arguments[0]) {
      const timer = timerOf(node.expression);
      // A string written out, built, chosen (`ok ? '…' : '…'`), spread in (`...['…', 0]`) or taken from an array
      // literal (`['…'][0]`).
      const stringy = (argument: ts.Expression): boolean => {
        const value = unwrap(argument);
        return (
          ts.isStringLiteralLike(value) ||
          ts.isTemplateExpression(value) ||
          ts.isTaggedTemplateExpression(value) ||
          ts.isSpreadElement(value) ||
          (ts.isElementAccessExpression(value) &&
            ts.isArrayLiteralExpression(unwrap(value.expression)) &&
            (unwrap(value.expression) as ts.ArrayLiteralExpression).elements.some(stringy)) ||
          (ts.isBinaryExpression(value) &&
            (value.operatorToken.kind === ts.SyntaxKind.PlusToken ||
              (LOGICAL_OPERATORS.has(value.operatorToken.kind) && (stringy(value.left) || stringy(value.right))))) ||
          (ts.isConditionalExpression(value) && (stringy(value.whenTrue) || stringy(value.whenFalse)))
        );
      };
      if (timer && TIMER_GLOBALS.has(timer) && stringy(node.arguments[0])) {
        report(node, `runs code from a string with ${timer}`);
      }
    }
    // Elements that load from a URL: a script, frame or plugin always; media when the URL may leave the app.
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      if (LOADING_ELEMENTS.has(tag)) report(node, `renders <${tag}>, which loads from its URL`);
      if (MEDIA_ELEMENTS.has(tag)) {
        node.attributes.properties.forEach((attribute) => {
          if (!ts.isJsxAttribute(attribute)) {
            // `<img {...props} />` may carry any `src`. An `<input>` loads only as `type="image"`, and form inputs
            // take spread props (`{...register('amount')}`): that case is for the review.
            if (tag !== 'input') {
              report(attribute, `spreads attributes into <${tag}>, whose URL the check cannot see`);
            }
            return;
          }
          const name = attribute.name.getText(source);
          if (!['src', 'srcSet', 'srcset', 'poster', 'data', 'href', 'xlinkHref'].includes(name)) return;
          const value = attribute.initializer;
          const literal =
            value && ts.isStringLiteral(value)
              ? value.text
              : value && ts.isJsxExpression(value) && value.expression && ts.isStringLiteralLike(value.expression)
                ? value.expression.text
                : undefined;
          if (literal === undefined || !isLocalUrl(literal, name.toLowerCase() === 'srcset')) {
            report(attribute, `loads <${tag} ${name}> from a URL that may leave the app`);
          }
        });
      }
    }
    // `document.createElement('img')`, also React's `createElement('img', { src })` imported by name.
    const createName = ts.isCallExpression(node)
      ? ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name.text
        : ts.isIdentifier(node.expression)
          ? node.expression.text
          : undefined
      : undefined;
    if (ts.isCallExpression(node) && createName && ['createElement', 'createElementNS'].includes(createName)) {
      const tag = node.arguments[createName === 'createElementNS' ? 1 : 0];
      if (!tag || !ts.isStringLiteralLike(tag)) {
        report(node, 'creates an element of a computed kind');
      } else if (
        // An `<input>` loads only once it is given `type="image"` and a `src`, which is for the review.
        tag.text.toLowerCase() !== 'input' &&
        [tag.text, tag.text.toLowerCase()].some((kind) => LOADING_ELEMENTS.has(kind) || MEDIA_ELEMENTS.has(kind))
      ) {
        report(node, `creates a <${tag.text}> element, which loads from its URL`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

/** What a file of the device transport module loads that is neither a device SDK nor a file of the module. */
export function hardwareModuleViolations(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const violations: string[] = [];
  const check = (node: ts.Node, specifier: ts.Node | undefined) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    if (!specifier || !ts.isStringLiteralLike(specifier)) {
      violations.push(`${file}:${line + 1}: loads a computed module`);
    } else if (!HARDWARE_PACKAGES.has(specifier.text) && !/^\.\/[a-z-]+$/.test(specifier.text)) {
      violations.push(`${file}:${line + 1}: imports '${specifier.text}', which is not a device SDK`);
    }
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) check(node, node.moduleSpecifier);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      check(node, node.arguments[0]);
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
      check(node, node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  // The network globals and code from strings, as in the wallet files.
  const globals = findViolations(file, text).filter((finding) =>
    /uses the network global|runs code from a string|uses eval|uses Function/.test(finding),
  );
  return [...violations, ...globals];
}

describe('wallet client rule: the device transport module of the hardware wallets', () => {
  const files = readdirSync(HARDWARE_DIR).filter((name) => SOURCE_FILE.test(name));

  it('finds the module', () => {
    expect(files).toEqual(expect.arrayContaining(['device-transport.ts', 'hardware-signer.ts', 'platform-support.ts']));
  });

  it('loads only the device SDKs and its own files, and uses no network global', () => {
    const violations = files.flatMap((name) =>
      hardwareModuleViolations(name, readFileSync(join(HARDWARE_DIR, name), 'utf8')),
    );
    expect(violations).toEqual([]);
  });

  it.each([
    ['a.ts', "import axios from 'axios';", "a.ts:1: imports 'axios', which is not a device SDK"],
    [
      'a.ts',
      "const m = await import('@dfx.swiss/react');",
      "a.ts:1: imports '@dfx.swiss/react', which is not a device SDK",
    ],
    ['a.ts', 'const m = await import(name);', 'a.ts:1: loads a computed module'],
    ['a.ts', "const m = require('../config/api');", "a.ts:1: imports '../config/api', which is not a device SDK"],
    ['a.ts', "export * from '../hooks/api.hook';", "a.ts:1: imports '../hooks/api.hook', which is not a device SDK"],
    ['a.ts', 'await fetch(url);', 'a.ts:1: uses the network global fetch'],
    // The device SDKs load only through the signers; the module itself imports none of them.
    [
      'a.ts',
      "import TrezorConnect from '@trezor/connect-web';",
      "a.ts:1: imports '@trezor/connect-web', which is not a device SDK",
    ],
    [
      'a.ts',
      "import { EsploraClient } from '@dfx.swiss/wallet';",
      "a.ts:1: imports '@dfx.swiss/wallet', which is not a device SDK",
    ],
  ])('reports %s: %s', (file, text, finding) => {
    expect(hardwareModuleViolations(file, text)).toEqual([finding]);
  });

  it.each([
    "const { TrezorSigner } = await import('@dfx.swiss/wallet/hardware/trezor');",
    "const m = await import('@dfx.swiss/wallet/hardware/bitbox02');",
    "import { deviceSupport } from './platform-support';",
    "import type { HardwareBitcoinSigner } from '@dfx.swiss/wallet/hardware';",
  ])('accepts %s', (text) => {
    expect(hardwareModuleViolations('a.ts', text)).toEqual([]);
  });
});

/**
 * The modules the Waystone adapter (`src/util/waystone-wallet.ts`) may load: the wallet package, the wallet file that
 * names the page's environment, the wallet's one reader of wallet-api's switches (a module without imports) and the
 * name of the build's environment. Nothing that reaches a service.
 */
const WAYSTONE_ADAPTER_MODULES = new Set([
  '@dfx.swiss/wallet',
  '../components/home/wallet/passkey-host',
  '../components/home/wallet/passkey-wallet-feature-switch',
  '../config/feature-flags',
]);

/**
 * The single names the adapter may import from a package it may not load as a whole: from @dfx.swiss/core only the
 * typed network check of wallet-api's `networks` (DFXswiss/packages#398), a pure function of the config answer, and
 * never its API client. @dfx.swiss/wallet loads @dfx.swiss/core itself, so this reaches nothing new.
 */
const WAYSTONE_ADAPTER_NAMES: Readonly<Record<string, ReadonlySet<string>>> = {
  '@dfx.swiss/core': new Set(['isWalletNetworkEnabled']),
};

/** Whether `node` imports only names of WAYSTONE_ADAPTER_NAMES from `module` (`import { a, b } from 'module'`). */
function onlyAdapterNames(node: ts.Node, module: string): boolean {
  const names = WAYSTONE_ADAPTER_NAMES[module];
  if (!names || !ts.isImportDeclaration(node)) return false;
  const clause = node.importClause;
  if (!clause || clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) return false;
  const { elements } = clause.namedBindings;
  return elements.length > 0 && elements.every((element) => names.has((element.propertyName ?? element.name).text));
}

/** What the Waystone adapter loads beyond WAYSTONE_ADAPTER_MODULES, and every network global or code from a string. */
export function waystoneAdapterViolations(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const violations: string[] = [];
  const check = (node: ts.Node, specifier: ts.Node | undefined) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    if (!specifier || !ts.isStringLiteralLike(specifier)) {
      violations.push(`${file}:${line + 1}: loads a computed module`);
    } else if (!WAYSTONE_ADAPTER_MODULES.has(specifier.text) && !onlyAdapterNames(node, specifier.text)) {
      violations.push(`${file}:${line + 1}: imports '${specifier.text}', which the Waystone adapter may not load`);
    }
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) check(node, node.moduleSpecifier);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      check(node, node.moduleReference.expression);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      check(node, node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const globals = findViolations(file, text).filter((finding) =>
    /uses the network global|runs code from a string|uses eval|uses Function/.test(finding),
  );
  return [...violations, ...globals];
}

describe('wallet client rule: the adapter of the Waystone network', () => {
  it('loads only the wallet package and the environment, and uses no network global', () => {
    const file = join(__dirname, '../util/waystone-wallet.ts');
    expect(waystoneAdapterViolations('waystone-wallet.ts', readFileSync(file, 'utf8'))).toEqual([]);
  });

  // Owner decision of 2026-12-18: no offline signing demo and no disposable keys in the app.
  it('neither loads the offline demo nor the disposable-key wallet of the package anywhere in the app', () => {
    const srcDir = join(__dirname, '..');
    const users = (readdirSync(srcDir, { recursive: true }) as string[])
      .filter((name) => SOURCE_FILE.test(name) && !name.includes('__tests__'))
      .filter((name) =>
        /\b(runWaystoneOfflineDemo|WAYSTONE_DEMO_ASSUMPTIONS|WaystoneLiveWallet|WaystoneRegtestExperiment)\b/.test(
          readFileSync(join(srcDir, name), 'utf8'),
        ),
      );
    expect(users).toEqual([]);
  });

  it.each([
    ['a.ts', "import axios from 'axios';", "a.ts:1: imports 'axios', which the Waystone adapter may not load"],
    [
      'a.ts',
      "import { useApi } from '@dfx.swiss/react';",
      "a.ts:1: imports '@dfx.swiss/react', which the Waystone adapter may not load",
    ],
    ['a.ts', 'const m = await import(name);', 'a.ts:1: loads a computed module'],
    [
      'a.ts',
      "const m = require('../config/api');",
      "a.ts:1: imports '../config/api', which the Waystone adapter may not load",
    ],
    ['a.ts', 'await fetch(url);', 'a.ts:1: uses the network global fetch'],
  ])('reports %s: %s', (file, text, finding) => {
    expect(waystoneAdapterViolations(file, text)).toEqual([finding]);
  });

  it('accepts the wallet package as a whole', () => {
    expect(waystoneAdapterViolations('a.ts', "import * as walletPackage from '@dfx.swiss/wallet';")).toEqual([]);
  });

  it("accepts core's typed network check alone, never core's client", () => {
    expect(waystoneAdapterViolations('a.ts', "import { isWalletNetworkEnabled } from '@dfx.swiss/core';")).toEqual([]);
    expect.assertions(8);
    for (const text of [
      "import { isWalletNetworkEnabled, WalletApi } from '@dfx.swiss/core';",
      "import { WalletApi as isWalletNetworkEnabled } from '@dfx.swiss/core';",
      "import {} from '@dfx.swiss/core';",
      "import core = require('@dfx.swiss/core');",
      "import * as core from '@dfx.swiss/core';",
      "import core from '@dfx.swiss/core';",
      "const core = await import('@dfx.swiss/core');",
    ]) {
      expect(waystoneAdapterViolations('a.ts', text)).toEqual([
        "a.ts:1: imports '@dfx.swiss/core', which the Waystone adapter may not load",
      ]);
    }
  });

  // Dependency boundary (DFXswiss/packages#376): the P2MR logic lives in @dfx.swiss/waystone, which only
  // @dfx.swiss/wallet uses; the app reads Waystone from the wallet package alone.
  it('reports the Waystone package itself, which the app reaches only through @dfx.swiss/wallet', () => {
    expect(waystoneAdapterViolations('a.ts', "import * as waystone from '@dfx.swiss/waystone';")).toEqual([
      "a.ts:1: imports '@dfx.swiss/waystone', which the Waystone adapter may not load",
    ]);
  });

  it('has no file of the app that loads @dfx.swiss/waystone, and no dependency on it', () => {
    const srcDir = join(__dirname, '..');
    const loaders = (readdirSync(srcDir, { recursive: true }) as string[])
      .filter((name) => SOURCE_FILE.test(name) && !name.includes('__tests__'))
      .filter((name) => /['"]@dfx\.swiss\/waystone(['"/])/.test(readFileSync(join(srcDir, name), 'utf8')));
    expect(loaders).toEqual([]);
    const manifest = JSON.parse(readFileSync(join(srcDir, '../package.json'), 'utf8')) as Record<string, unknown>;
    const sections = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
    for (const section of sections) {
      expect(Object.keys((manifest[section] as Record<string, string> | undefined) ?? {})).not.toContain(
        '@dfx.swiss/waystone',
      );
    }
  });
});

/** The page of the swap, outside the wallet files: it gets its one DFX call from the desk and makes none itself. */
const SWAP_DIR = join(__dirname, '../components/home/wallet-swap');

/** Every request the wallet may send to the DFX API, all in passkey-dfx-account.ts: method, URL and the body's fields. */
const DFX_API_CALLS = [
  'DELETE historyGrant/${id}',
  // The two routes of the existing DFX login (the SDK's sign-in calls the same), beside the session of buy and sell: for
  // a swap into the Lightning balance the wallet's Spark address signs in to the same DFX account.
  'GET auth/signMessage?address=${encodeURIComponent(address)}',
  'POST auth {address, signature}',
  'POST historyGrant',
  'PUT swap/paymentInfos {sourceAsset, targetAsset, amount, exactPrice}',
];

/** The values the page of the swap may import from the DFX packages: pure formatting and the codes of an answer. */
const SWAP_PAGE_IMPORTS = new Set(['Utils', 'TransactionError', 'TransactionType']);

/**
 * The only texts of the wallet that name a swap route: the order at the DFX API and the wallet's own page. wallet-api's
 * list of the assets is a method of WalletApi (`swapAssets`), so the app names no route for it.
 */
const SWAP_ROUTE_TEXTS: Record<string, string> = {
  'passkey-dfx-account.ts': 'swap/paymentInfos',
  // The wallet's own page.
  'passkey-wallet-routes.ts': '${WALLET_ROOT}/swap',
};

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

const parse = (name: string, source: string): ts.SourceFile =>
  ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, scriptKind(name));

/** The text of a string or template, constants of the file written out; undefined for anything else. */
function writtenText(node: ts.Expression, constants: ReadonlyMap<string, string>): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isIdentifier(node)) return constants.get(node.text);
  if (!ts.isTemplateExpression(node)) return undefined;
  return node.templateSpans.reduce((text, { expression, literal }) => {
    const known = writtenText(expression, constants);
    return `${text}${known ?? `\${${expression.getText()}}`}${literal.text}`;
  }, node.head.text);
}

/** Every use of `call` of useApi as `METHOD url {fields of the body}`; one the check cannot read is reported as such. */
export function dfxApiCalls(name: string, source: string): string[] {
  const file = parse(name, source);
  const constants = new Map<string, string>();
  const calls: string[] = [];
  walk(file, (node) => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) return;
    if (ts.isStringLiteralLike(node.initializer)) constants.set(node.name.text, node.initializer.text);
  });
  walk(file, (node) => {
    if (!ts.isIdentifier(node) || node.text !== 'call' || ts.isBindingElement(node.parent)) return;
    const { parent } = node;
    const options = ts.isCallExpression(parent) && parent.expression === node ? parent.arguments[0] : undefined;
    if (!options || !ts.isObjectLiteralExpression(options) || !options.properties.every(ts.isPropertyAssignment)) {
      calls.push(`unreadable: ${parent.getText()}`);
      return;
    }
    const field = (key: string) =>
      options.properties.filter(ts.isPropertyAssignment).find((property) => property.name.getText() === key)
        ?.initializer;
    const url = field('url');
    const method = field('method');
    const data = field('data');
    const body = !data
      ? ''
      : ts.isObjectLiteralExpression(data)
        ? ` {${data.properties.map((property) => property.name?.getText() ?? property.getText()).join(', ')}}`
        : ` ${data.getText()}`;
    calls.push(
      `${(method && writtenText(method, constants)) ?? 'unreadable'} ${(url && writtenText(url, constants)) ?? 'unreadable'}${body}`,
    );
  });
  return calls.sort();
}

/** Texts that name a route with a segment `swap` (also inside a longer URL), beyond SWAP_ROUTE_TEXTS of the file. */
export function swapRouteTexts(name: string, source: string): string[] {
  const found: string[] = [];
  walk(parse(name, source), (node) => {
    if (!ts.isStringLiteralLike(node) && !ts.isTemplateExpression(node)) return;
    const text = writtenText(node, new Map()) as string;
    // `swap` alone is the name of the page or of an order's kind, `Swap` its label and `screens/swap` the scope of its
    // translations; as a URL only `call` could use them (dfxApiCalls).
    if (['swap', 'Swap', 'screens/swap'].includes(text) || !/(^|\/)swap([/?#]|$)/i.test(text)) return;
    if (SWAP_ROUTE_TEXTS[name] !== text) found.push(`${name}: ${text}`);
  });
  return found;
}

/** What a file of the page of the swap may not do: load a client, a hook or another value of a DFX package, or send. */
export function swapPageViolations(name: string, source: string): string[] {
  const found: string[] = [];
  walk(parse(name, source), (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const from = node.moduleSpecifier.text;
      const clause = node.importClause;
      if (clause?.isTypeOnly || from.startsWith('.')) return;
      if (!GOVERNED_PACKAGE.test(from)) {
        if (!ALLOWED_PACKAGES.has(from)) found.push(`${name}: imports '${from}'`);
        return;
      }
      const names = clause?.namedBindings;
      if (!names || !ts.isNamedImports(names) || clause.name) {
        found.push(`${name}: imports '${from}' as a whole`);
        return;
      }
      for (const { isTypeOnly, propertyName, name: local } of names.elements) {
        const imported = (propertyName ?? local).text;
        if (!isTypeOnly && !SWAP_PAGE_IMPORTS.has(imported)) found.push(`${name}: uses ${imported} of '${from}'`);
      }
    } else if (ts.isIdentifier(node) && (NETWORK_GLOBALS.has(node.text) || node.text === 'includeTx')) {
      found.push(`${name}: uses ${node.text}`);
    }
  });
  return found;
}

describe('wallet client rule: the swap through DFX', () => {
  const walletSource = (name: string) => readFileSync(join(WALLET_DIR, name), 'utf8');
  const swapFiles = () => readdirSync(SWAP_DIR);
  const swapSource = (name: string) => readFileSync(join(SWAP_DIR, name), 'utf8');

  it('sends exactly the named requests to the DFX API', () => {
    expect(dfxApiCalls('passkey-dfx-account.ts', walletSource('passkey-dfx-account.ts'))).toEqual(DFX_API_CALLS);
  });

  it('names no other swap route in the wallet files and in the page of the swap', () => {
    expect(walletFiles().flatMap((name) => swapRouteTexts(name, walletSource(name)))).toEqual([]);
    expect(swapFiles().flatMap((name) => swapRouteTexts(name, swapSource(name)))).toEqual([]);
    // The named texts are there: the check reads them where it allows them.
    for (const [name, text] of Object.entries(SWAP_ROUTE_TEXTS)) expect(walletSource(name)).toContain(text);
  });

  it('gives the page of the swap no DFX client, no hook of the DFX API and no request of its own', () => {
    expect(swapFiles()).toEqual(expect.arrayContaining(['wallet-swap-page.tsx', 'wallet-swap-flow.tsx']));
    expect(swapFiles().flatMap((name) => swapPageViolations(name, swapSource(name)))).toEqual([]);
  });

  it.each([
    ["call({ url: 'auth/signUp', method: 'POST', data: { address } });", 'POST auth/signUp {address}'],
    ["call({ url: 'auth', method: 'POST', data: { address, wallet } });", 'POST auth {address, wallet}'],
    ["call({ url: 'swap/quote', method: 'PUT', data: { amount } });", 'PUT swap/quote {amount}'],
    ["call({ url: 'swap/paymentInfos', method: 'PUT', data: request });", 'PUT swap/paymentInfos request'],
    [
      "const PATH = 'swap'; call({ url: `${PATH}/paymentInfos/${id}/confirm`, method: 'PUT' });",
      'PUT swap/paymentInfos/${id}/confirm',
    ],
    ["call({ url: `swap/paymentInfos/${id}/tx`, method: 'GET' });", 'GET swap/paymentInfos/${id}/tx'],
    ["call({ url: 'swap', method: 'GET' });", 'GET swap'],
    ["call({ url: `swap/${id}/history`, method: 'GET' });", 'GET swap/${id}/history'],
    [
      "call({ url: 'swap/paymentInfos', method: 'PUT', data: { includeTx: true } });",
      'PUT swap/paymentInfos {includeTx}',
    ],
    ["call({ url: 'swap/paymentInfos?includeTx=true', method: 'PUT' });", 'PUT swap/paymentInfos?includeTx=true'],
    ['call({ url: path, method: verb });', 'unreadable unreadable'],
    ['call({ ...options });', 'unreadable: call({ ...options })'],
    ['call(options);', 'unreadable: call(options)'],
    ['const send = call;', 'unreadable: send = call'],
  ])('fails for another request of the DFX API: %s', (source, request) => {
    expect(dfxApiCalls('a.ts', source)).toEqual([request]);
    expect(DFX_API_CALLS).not.toContain(request);
  });

  it.each([
    ["url: 'swap/quote'", 'swap/quote'],
    ["url: 'swap/paymentInfos'", 'swap/paymentInfos'],
    ["url: 'https://api.dfx.swiss/v1/swap'", 'https://api.dfx.swiss/v1/swap'],
    ["url: 'v1/swap?id=1'", 'v1/swap?id=1'],
    ['url: `swap/paymentInfos/${id}/confirm`', 'swap/paymentInfos/${id}/confirm'],
    ['url: `${base}/swap/${id}`', '${base}/swap/${id}'],
  ])('fails for another swap route in a wallet file: %s', (field, text) => {
    expect(swapRouteTexts('passkey-swap.ts', `request({ ${field} });`)).toEqual([`passkey-swap.ts: ${text}`]);
  });

  it('allows a route text only in its own file, and the name of the page anywhere', () => {
    expect(swapRouteTexts('passkey-dfx-account.ts', "const a = 'swap/paymentInfos';")).toEqual([]);
    expect(swapRouteTexts('passkey-dfx-account.ts', "const a = 'wallet/swap/assets';")).toHaveLength(1);
    expect(swapRouteTexts('passkey-desk.tsx', "openPage('swap'); import('./wallet-swap/wallet-swap-page');")).toEqual(
      [],
    );
  });

  it.each([
    ["import { useSwap } from '@dfx.swiss/react';", "a.ts: uses useSwap of '@dfx.swiss/react'"],
    ["import { useApi as api } from '@dfx.swiss/react';", "a.ts: uses useApi of '@dfx.swiss/react'"],
    ["import * as dfx from '@dfx.swiss/react';", "a.ts: imports '@dfx.swiss/react' as a whole"],
    ["import '@dfx.swiss/core';", "a.ts: imports '@dfx.swiss/core' as a whole"],
    ["import axios from 'axios';", "a.ts: imports 'axios'"],
    ['fetch(url);', 'a.ts: uses fetch'],
    ['order({ includeTx: true });', 'a.ts: uses includeTx'],
  ])('fails for a request of the page of the swap: %s', (source, violation) => {
    expect(swapPageViolations('a.ts', source)).toEqual([violation]);
  });
});

describe('wallet client rule: the passkey wallet of this app talks to wallet-api only', () => {
  it('finds the wallet files', () => {
    expect(walletFiles()).toEqual(expect.arrayContaining(['wallet-client.ts', 'passkey-desk.tsx']));
  });

  it('has no file with a wallet name that is not a source file the check reads', () => {
    expect(walletNonSourceFiles()).toEqual([]);
  });

  it('has no wallet file that calls another service itself', () => {
    const violations = walletFiles().flatMap((name) =>
      findViolations(name, readFileSync(join(WALLET_DIR, name), 'utf8')),
    );
    expect(violations).toEqual([]);
  });

  it('lets only passkey-lnurl-direct.ts use fetch, by its bare name, and no other network global', () => {
    expect(findViolations('passkey-lnurl-direct.ts', 'await fetch(url);')).toEqual([]);
    expect(findViolations('passkey-lnurl-direct.ts', 'window.fetch(url);')).toEqual([
      'passkey-lnurl-direct.ts:1: uses the network global window.fetch',
    ]);
    expect(findViolations('passkey-lnurl-direct.ts', 'new WebSocket(url);')).toEqual([
      'passkey-lnurl-direct.ts:1: uses the network global WebSocket',
    ]);
    expect(findViolations('passkey-spark-send.tsx', 'await fetch(url);')).toEqual([
      'passkey-spark-send.tsx:1: uses the network global fetch',
    ]);
  });

  it('builds its WalletApi on the versioned DFX API URL, below which WalletApi addresses only wallet/', () => {
    mockHttpClients.length = 0;
    mockWalletApis.length = 0;
    const api = createWalletApi() as unknown as { http: unknown };
    expect(mockHttpClients).toEqual([{ apiUrl: `${Api.url.replace(/\/$/, '')}/${Api.version}` }]);
    expect(mockWalletApis).toHaveLength(1);
    expect(api.http).toBe(mockWalletApis[0]);
  });

  it('creates no other client in the wallet files than the WalletApi of createWalletApi', () => {
    const constructions = walletFiles().flatMap((name) =>
      [...readFileSync(join(WALLET_DIR, name), 'utf8').matchAll(/new (DfxHttpClient|WalletApi)\(/g)].map(
        (match) => `${name}: ${match[1]}`,
      ),
    );
    expect(constructions).toEqual(['wallet-client.ts: DfxHttpClient', 'wallet-client.ts: WalletApi']);
  });

  it.each([
    ['a.ts', "import axios from 'axios';", "a.ts:1: imports 'axios', which opens its own connections"],
    ['a.ts', 'await fetch(url);', 'a.ts:1: uses the network global fetch'],
    ['a.ts', 'window.fetch(url);', 'a.ts:1: uses the network global window.fetch'],
    ['a.ts', 'new WebSocket(url);', 'a.ts:1: uses the network global WebSocket'],
    ['a.ts', "import { useApi } from '@dfx.swiss/react';", "a.ts:1: uses useApi of '@dfx.swiss/react', not wallet-api"],
    [
      'a.ts',
      "import { WalletDataApi } from '@dfx.swiss/core';",
      "a.ts:1: uses WalletDataApi of '@dfx.swiss/core', not wallet-api",
    ],
    [
      'a.ts',
      "import { useAuthContext } from '@dfx.swiss/react';",
      "a.ts:1: uses useAuthContext of '@dfx.swiss/react', not wallet-api",
    ],
    [
      'a.ts',
      "const sdk = await import('@breeztech/breez-sdk-spark');",
      "a.ts:1: imports '@breeztech/breez-sdk-spark', which opens its own connections",
    ],
    // App modules outside the wallet folder wrap the DFX API; only the listed ones are allowed.
    [
      'passkey-desk.tsx',
      "import { useBlockchainBalance } from '../../../hooks/blockchain-balance.hook';",
      "passkey-desk.tsx:1: imports '../../../hooks/blockchain-balance.hook', which is not an allowed module for the wallet",
    ],
    [
      'passkey-desk.tsx',
      "import { useBlockchainBalance } from 'src/hooks/blockchain-balance.hook';",
      "passkey-desk.tsx:1: imports 'src/hooks/blockchain-balance.hook', which is not an allowed module for the wallet",
    ],
    [
      'passkey-desk.tsx',
      "import { useSettingsContext, useFiat } from '../../../contexts/settings.context';",
      "passkey-desk.tsx:1: uses useFiat of '../../../contexts/settings.context', not wallet-api",
    ],
    [
      'passkey-desk.tsx',
      "import { useWalletContext } from '../../../contexts/wallet.context';",
      "passkey-desk.tsx:1: imports '../../../contexts/wallet.context', which is not an allowed module for the wallet",
    ],
    [
      'passkey-desk.tsx',
      "import ConnectMetaMask from './connect-metamask';",
      "passkey-desk.tsx:1: imports './connect-metamask' from the wallet folder, which is not a wallet file",
    ],
    // Every way of loading or passing on a governed module is checked, not only named imports.
    [
      'a.ts',
      "import * as react from '@dfx.swiss/react';",
      "a.ts:1: imports all of '@dfx.swiss/react', not only its allowed names",
    ],
    [
      'a.ts',
      "import core from '@dfx.swiss/core';",
      "a.ts:1: imports all of '@dfx.swiss/core', not only its allowed names",
    ],
    [
      'a.ts',
      "const { useApi } = await import('@dfx.swiss/react');",
      "a.ts:1: loads '@dfx.swiss/react' at runtime, outside the allowed imports",
    ],
    [
      'a.ts',
      "const client = require('@dfx.swiss/core').DfxApiClient;",
      "a.ts:1: loads '@dfx.swiss/core' at runtime, outside the allowed imports",
    ],
    ['a.ts', "export { useApi } from '@dfx.swiss/react';", "a.ts:1: uses useApi of '@dfx.swiss/react', not wallet-api"],
    [
      'a.ts',
      "export * from '@dfx.swiss/core';",
      "a.ts:1: imports all of '@dfx.swiss/core', not only its allowed names",
    ],
    [
      'a.ts',
      "import { DfxHttpClient } from '@dfx.swiss/core';",
      "a.ts:1: uses DfxHttpClient of '@dfx.swiss/core', not wallet-api",
    ],
    // Subpaths of the DFX packages count as the package.
    [
      'a.ts',
      "import { useApi } from '@dfx.swiss/react/dist/index';",
      "a.ts:1: uses useApi of '@dfx.swiss/react/dist/index', not wallet-api",
    ],
    [
      'a.ts',
      "import { DfxApiClient } from '@dfx.swiss/core/dist/client/DfxApiClient';",
      "a.ts:1: uses DfxApiClient of '@dfx.swiss/core/dist/client/DfxApiClient', not wallet-api",
    ],
    [
      'a.ts',
      "export * from '@dfx.swiss/react/dist';",
      "a.ts:1: imports all of '@dfx.swiss/react/dist', not only its allowed names",
    ],
    [
      'a.ts',
      "const r = await import('@dfx.swiss/react/dist/index');",
      "a.ts:1: loads '@dfx.swiss/react/dist/index' at runtime, outside the allowed imports",
    ],
    // npm packages: an allow list, not a deny list.
    [
      'a.ts',
      "import { Alchemy } from 'alchemy-sdk';",
      "a.ts:1: imports 'alchemy-sdk', which is not an allowed package for the wallet",
    ],
    [
      'a.ts',
      "import { TatumSDK } from '@tatumio/tatum';",
      "a.ts:1: imports '@tatumio/tatum', which is not an allowed package for the wallet",
    ],
    [
      'a.ts',
      "import { Connection } from '@solana/web3.js';",
      "a.ts:1: imports '@solana/web3.js', which is not an allowed package for the wallet",
    ],
    [
      'a.ts',
      "const sdk = await import('tronweb');",
      "a.ts:1: imports 'tronweb', which is not an allowed package for the wallet",
    ],
    [
      'a.ts',
      "import 'some-polyfill';",
      "a.ts:1: imports 'some-polyfill', which is not an allowed package for the wallet",
    ],
    [
      'a.ts',
      "import { x } from 'react-dom/server';",
      "a.ts:1: imports 'react-dom/server', which is not an allowed package for the wallet",
    ],
    // A computed module name cannot be checked.
    ['a.ts', 'const m = await import(`../../../hooks/${name}`);', 'a.ts:1: loads a computed module'],
    ['a.ts', 'const m = await import(name);', 'a.ts:1: loads a computed module'],
    ['a.ts', "const m = require('../' + name);", 'a.ts:1: loads a computed module'],
    // Module loading the check cannot follow.
    [
      'a.ts',
      "const hooks = require.context('../../../hooks', true, /\\.hook$/);",
      'a.ts:1: uses require other than as a direct call',
    ],
    ['a.ts', "const r = require; r('axios');", 'a.ts:1: uses require other than as a direct call'],
    ['a.ts', "const hooks = import.meta.webpackContext('../../../hooks');", 'a.ts:1: uses import.meta'],
    [
      'a.ts',
      "const w = new Worker(new URL('./worker.ts', import.meta.url));",
      'a.ts:1: starts a worker with Worker, whose code the check does not see',
    ],
    ['a.ts', "import axios = require('axios');", "a.ts:1: imports 'axios', which opens its own connections"],
    [
      'a.ts',
      "const a = module.require('axios');",
      'a.ts:1: uses module.require, which loads modules the check does not see',
    ],
    [
      'a.ts',
      'const m = __webpack_require__(id);',
      'a.ts:1: uses __webpack_require__, which loads modules the check does not see',
    ],
    [
      'a.ts',
      'const w = new window.Worker(u);',
      'a.ts:1: starts a worker with window.Worker, whose code the check does not see',
    ],
    [
      'a.ts',
      'const w = new globalThis.SharedWorker(u);',
      'a.ts:1: starts a worker with globalThis.SharedWorker, whose code the check does not see',
    ],
    [
      'a.ts',
      "navigator.serviceWorker.register('/sw.js');",
      'a.ts:1: starts a worker with navigator.serviceWorker, whose code the check does not see',
    ],
    ['a.ts', "window['fetch'](u);", 'a.ts:1: uses the network global window.fetch'],
    ['a.ts', 'const pc = new RTCPeerConnection();', 'a.ts:1: uses the network global RTCPeerConnection'],
    // Other names of the global object, chains and destructuring.
    ['a.ts', 'top.fetch(u);', 'a.ts:1: uses the network global top.fetch'],
    ['a.ts', 'parent.fetch(u);', 'a.ts:1: uses the network global parent.fetch'],
    ['a.ts', 'window.top.fetch(u);', 'a.ts:1: uses the network global window.top.fetch'],
    ['a.ts', 'window[0].fetch(u);', 'a.ts:1: uses the network global window[0].fetch'],
    ['a.ts', 'document.defaultView.fetch(u);', 'a.ts:1: uses the network global document.defaultView.fetch'],
    ['a.ts', "globalThis['window'].fetch(u);", 'a.ts:1: uses the network global globalThis.window.fetch'],
    ['a.ts', 'const { fetch } = globalThis;', 'a.ts:1: uses the network global globalThis.fetch'],
    [
      'a.ts',
      'const { navigator: { sendBeacon } } = window;',
      'a.ts:1: uses the network global window.navigator.sendBeacon',
    ],
    ['a.ts', "const { ['fe' + 'tch']: f } = window;", 'a.ts:1: reads a computed property of window'],
    ['a.ts', 'let f; ({ fetch: f } = globalThis);', 'a.ts:1: uses the network global globalThis.fetch'],
    ['a.ts', 'const { ...all } = window;', 'a.ts:1: copies the properties of window'],
    // Code from a string.
    ['a.ts', "eval('fe' + 'tch')(u);", 'a.ts:1: runs code from a string with eval'],
    ['a.ts', "Function('return this')().fetch(u);", 'a.ts:1: runs code from a string with Function'],
    ['a.ts', "const f = new Function('u', 'return fetch(u)');", 'a.ts:1: runs code from a string with Function'],
    ['a.ts', "setTimeout('fetch(u)', 0);", 'a.ts:1: runs code from a string with setTimeout'],
    ['a.ts', '(0, eval)(code);', 'a.ts:1: runs code from a string with eval'],
    ['a.ts', 'const run = eval;', 'a.ts:1: runs code from a string with eval'],
    ['a.ts', 'window.eval(code);', 'a.ts:1: runs code from a string with window.eval'],
    ['a.ts', "globalThis['Function'](code)();", 'a.ts:1: runs code from a string with globalThis.Function'],
    ['a.ts', 'const { eval: run } = window;', 'a.ts:1: runs code from a string with window.eval'],
    ['a.ts', "window.setTimeout('fetch(u)', 0);", 'a.ts:1: runs code from a string with setTimeout'],
    ['a.ts', 'setInterval(`fetch(${u})`, 9);', 'a.ts:1: runs code from a string with setInterval'],
    // webpack's runtime reaches every module of the bundle.
    [
      'a.ts',
      'const m = __webpack_modules__[id];',
      'a.ts:1: uses __webpack_modules__, which loads modules the check does not see',
    ],
    [
      'a.ts',
      'self.webpackChunkapp.push([[0], {}, (r) => r(id)]);',
      'a.ts:1: uses webpackChunkapp, which loads modules the check does not see',
    ],
    // HTML written as a string.
    [
      'a.ts',
      'el.innerHTML = `<img src="${u}">`;',
      'a.ts:1: writes HTML with innerHTML, whose elements may load from any URL',
    ],
    [
      'a.ts',
      "el.insertAdjacentHTML('beforeend', html);",
      'a.ts:1: writes HTML with insertAdjacentHTML, whose elements may load from any URL',
    ],
    ['a.ts', 'document.write(html);', 'a.ts:1: writes HTML with write, whose elements may load from any URL'],
    ['a.ts', 'frame.srcdoc = html;', 'a.ts:1: writes HTML with srcdoc, whose elements may load from any URL'],
    [
      'passkey-x.tsx',
      'const a = <div dangerouslySetInnerHTML={{ __html: html }} />;',
      'passkey-x.tsx:1: writes HTML with dangerouslySetInnerHTML, whose elements may load from any URL',
    ],
    ['a.ts', 'const g = { ...window };', 'a.ts:1: copies the properties of window'],
    // Indirect forms of the same.
    [
      'a.ts',
      "(() => undefined).constructor('return fetch')()(u);",
      'a.ts:1: uses a constructor, which may be Function and run code from a string',
    ],
    ['a.ts', "setTimeout.call(window, 'fetch(u)', 0);", 'a.ts:1: uses setTimeout other than as a direct call'],
    ['a.ts', 'const t = window.setInterval;', 'a.ts:1: uses setInterval other than as a direct call'],
    [
      'a.ts',
      'el.insertAdjacentHTML.call(el, p, h);',
      'a.ts:1: writes HTML with insertAdjacentHTML, whose elements may load from any URL',
    ],
    ['a.ts', 'document.open().write(h);', 'a.ts:1: writes HTML with write, whose elements may load from any URL'],
    ['a.ts', '[el.innerHTML] = [h];', 'a.ts:1: writes HTML with innerHTML, whose elements may load from any URL'],
    ['a.ts', 'el.setHTMLUnsafe(h);', 'a.ts:1: writes HTML with setHTMLUnsafe, whose elements may load from any URL'],
    [
      'a.ts',
      'range.createContextualFragment(h);',
      'a.ts:1: writes HTML with createContextualFragment, whose elements may load from any URL',
    ],
    [
      'a.ts',
      "new DOMParser().parseFromString(h, 'text/html');",
      'a.ts:1: writes HTML with parseFromString, whose elements may load from any URL',
    ],
    [
      'passkey-x.tsx',
      'const a = <div {...{ dangerouslySetInnerHTML: { __html: h } }} />;',
      'passkey-x.tsx:1: writes HTML with dangerouslySetInnerHTML, whose elements may load from any URL',
    ],
    [
      'a.ts',
      'window.document.defaultView.fetch(u);',
      'a.ts:1: uses the network global window.document.defaultView.fetch',
    ],
    ['a.ts', "window['0'].fetch(u);", 'a.ts:1: uses the network global window[0].fetch'],
    [
      'a.ts',
      'el.ownerDocument.defaultView.fetch(u);',
      'a.ts:1: uses the network global el.ownerDocument.defaultView.fetch',
    ],
    ['a.ts', '(0, window).fetch(u);', 'a.ts:1: uses the network global window.fetch'],
    ['a.ts', '(ok ? window : self).fetch(u);', 'a.ts:1: uses the network global window.fetch'],
    [
      'a.ts',
      'let s; ({ navigator: { sendBeacon: s } } = window);',
      'a.ts:1: uses the network global window.navigator.sendBeacon',
    ],
    ['a.ts', 'let f; [{ fetch: f }] = [window];', 'a.ts:1: uses the network global window.fetch'],
    [
      'a.ts',
      "const { constructor: F } = () => 0; F('return fetch')()(u);",
      'a.ts:1: uses a constructor, which may be Function and run code from a string',
    ],
    [
      'a.ts',
      "(() => 0).constructor.call(null, 'return fetch')()(u);",
      'a.ts:1: uses a constructor, which may be Function and run code from a string',
    ],
    ['a.ts', 'el.ownerDocument.write(h);', 'a.ts:1: writes HTML with write, whose elements may load from any URL'],
    [
      'a.ts',
      'Document.prototype.write.call(document, h);',
      'a.ts:1: writes HTML with write, whose elements may load from any URL',
    ],
    ['a.ts', "setTimeout(ok ? 'fetch(u)' : 'x', 0);", 'a.ts:1: runs code from a string with setTimeout'],
    ['a.ts', "setTimeout(...['fetch(u)', 0]);", 'a.ts:1: runs code from a string with setTimeout'],
    ['a.ts', "setTimeout(['fetch(u)'][0], 0);", 'a.ts:1: runs code from a string with setTimeout'],
    ['a.ts', "setTimeout(code ?? 'fetch(u)', 0);", 'a.ts:1: runs code from a string with setTimeout'],
    [
      'wallet-client.ts',
      "import { DfxHttpClient } from '@dfx.swiss/core';\nexport const P = DfxHttpClient.prototype;",
      'wallet-client.ts:2: passes on DfxHttpClient, an exception of this file only',
    ],
    [
      'wallet-client.ts',
      "import { DfxHttpClient } from '@dfx.swiss/core';\nexport const Http = DfxHttpClient.bind(null);",
      'wallet-client.ts:2: passes on DfxHttpClient, an exception of this file only',
    ],
    [
      'passkey-x.tsx',
      'const a = <feImage href={u} />;',
      'passkey-x.tsx:1: loads <feImage href> from a URL that may leave the app',
    ],
    // WalletApi and the other per-file exceptions stay in their file.
    [
      'passkey-desk.tsx',
      "import { WalletApi as W } from '@dfx.swiss/core';",
      "passkey-desk.tsx:1: uses WalletApi of '@dfx.swiss/core', not wallet-api",
    ],
    [
      'wallet-client.ts',
      "export { DfxHttpClient } from '@dfx.swiss/core';",
      "wallet-client.ts:1: uses DfxHttpClient of '@dfx.swiss/core', not wallet-api",
    ],
    [
      'passkey-dfx-account.ts',
      "import { useWalletContext } from '../../../contexts/wallet.context';\nexport { useWalletContext };",
      'passkey-dfx-account.ts:2: passes on useWalletContext, an exception of this file only',
    ],
    [
      'wallet-client.ts',
      "import { DfxHttpClient } from '@dfx.swiss/core';\nexport const C = DfxHttpClient;",
      'wallet-client.ts:2: passes on DfxHttpClient, an exception of this file only',
    ],
    [
      'passkey-dfx-account.ts',
      "import { useAuthContext as a } from '@dfx.swiss/react';\nexport default a;",
      'passkey-dfx-account.ts:2: passes on a, an exception of this file only',
    ],
    [
      'wallet-client.ts',
      "import { DfxHttpClient } from '@dfx.swiss/core';\nconst X = DfxHttpClient;\nexport { X };",
      'wallet-client.ts:2: passes on DfxHttpClient, an exception of this file only',
    ],
    [
      'wallet-client.ts',
      "import { DfxHttpClient } from '@dfx.swiss/core';\nexport const clients = { DfxHttpClient };",
      'wallet-client.ts:2: passes on DfxHttpClient, an exception of this file only',
    ],
    [
      'wallet-client.ts',
      "import { WalletApi } from '@dfx.swiss/core';\nexport function c() {\n  return WalletApi;\n}",
      'wallet-client.ts:3: passes on WalletApi, an exception of this file only',
    ],
    ['a.ts', 'new PaymentRequest([{ supportedMethods: u }], d);', 'a.ts:1: uses the network global PaymentRequest'],
    // Elements that load from a URL.
    [
      'passkey-x.tsx',
      'const a = <script src="https://x.example/sdk.js" />;',
      'passkey-x.tsx:1: renders <script>, which loads from its URL',
    ],
    ['passkey-x.tsx', 'const a = <iframe src={u} />;', 'passkey-x.tsx:1: renders <iframe>, which loads from its URL'],
    [
      'passkey-x.tsx',
      'const a = <img src={`https://api.example/?a=${addr}`} />;',
      'passkey-x.tsx:1: loads <img src> from a URL that may leave the app',
    ],
    [
      'passkey-x.tsx',
      'const a = <img src="https://x.example/p.png" />;',
      'passkey-x.tsx:1: loads <img src> from a URL that may leave the app',
    ],
    [
      'a.ts',
      "const s = document.createElement('script');",
      'a.ts:1: creates a <script> element, which loads from its URL',
    ],
    ['a.ts', "const i = document.createElement('img');", 'a.ts:1: creates a <img> element, which loads from its URL'],
    ['a.ts', 'const e = document.createElement(kind);', 'a.ts:1: creates an element of a computed kind'],
    [
      'a.ts',
      "const i = createElement('img', { src: u });",
      'a.ts:1: creates a <img> element, which loads from its URL',
    ],
    ['passkey-x.tsx', 'const a = <form action={u} />;', 'passkey-x.tsx:1: renders <form>, which loads from its URL'],
    ['passkey-x.tsx', 'const a = <base href={u} />;', 'passkey-x.tsx:1: renders <base>, which loads from its URL'],
    [
      'passkey-x.tsx',
      'const a = <img {...props} />;',
      'passkey-x.tsx:1: spreads attributes into <img>, whose URL the check cannot see',
    ],
    [
      'passkey-x.tsx',
      'const a = <img src="/\\x.example/p.png" />;',
      'passkey-x.tsx:1: loads <img src> from a URL that may leave the app',
    ],
    [
      'passkey-x.tsx',
      'const a = <img srcSet="/a.png 1x, https://x.example/b.png 2x" />;',
      'passkey-x.tsx:1: loads <img srcSet> from a URL that may leave the app',
    ],
    [
      'passkey-x.tsx',
      'const a = <img srcSet="data:image/png;base64,iVBORw0KGgo= 1x, https://x.example/b.png 2x" />;',
      'passkey-x.tsx:1: loads <img srcSet> from a URL that may leave the app',
    ],
    [
      'passkey-x.tsx',
      'const a = <img srcSet="/a.png 1x,https://x.example/b.png 2x" />;',
      'passkey-x.tsx:1: loads <img srcSet> from a URL that may leave the app',
    ],
    ['a.ts', 'await caches.open(name);', 'a.ts:1: uses the network global caches'],
    ['a.ts', 'const a = new Audio(u);', 'a.ts:1: uses the network global Audio'],
    ['a.ts', 'const i = new window.Image();', 'a.ts:1: uses the network global window.Image'],
    ['a.ts', "const i = new window['Image']();", 'a.ts:1: uses the network global window.Image'],
    ['a.ts', 'const t = new WebTransport(url);', 'a.ts:1: uses the network global WebTransport'],
    ['a.ts', "new Image().src = 'https://x.example/?a=' + addr;", 'a.ts:1: uses the network global Image'],
    ['a.ts', 'const I = window.Image; new I();', 'a.ts:1: uses the network global window.Image'],
    ['a.ts', 'const { Image: I } = window;', 'a.ts:1: uses the network global window.Image'],
    ['a.ts', 'fetchLater(u);', 'a.ts:1: uses the network global fetchLater'],
    ['a.ts', 'new WebSocketStream(u);', 'a.ts:1: uses the network global WebSocketStream'],
    ['a.ts', 'new webkitRTCPeerConnection();', 'a.ts:1: uses the network global webkitRTCPeerConnection'],
    [
      'passkey-x.tsx',
      'const a = <meta httpEquiv="refresh" content={u} />;',
      'passkey-x.tsx:1: renders <meta>, which loads from its URL',
    ],
    ['a.ts', 'const f = globalThis[name];', 'a.ts:1: reads a computed property of globalThis'],
    ['a.ts', 'window.navigator.sendBeacon(u, b);', 'a.ts:1: uses the network global window.navigator.sendBeacon'],
    // JSX in a .js or .jsx wallet file is parsed, so the code inside it is checked.
    [
      'passkey-x.js',
      'export const A = () => <div>{fetch(url)}</div>;',
      'passkey-x.js:1: uses the network global fetch',
    ],
    [
      'passkey-x.jsx',
      "export const A = () => <div>{import('axios')}</div>;",
      "passkey-x.jsx:1: imports 'axios', which opens its own connections",
    ],
    // @dfx.swiss/wallet: only its allowed names, not its own data paths.
    [
      'a.ts',
      "import { EsploraClient } from '@dfx.swiss/wallet';",
      "a.ts:1: uses EsploraClient of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import { DfxData } from '@dfx.swiss/wallet';",
      "a.ts:1: uses DfxData of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import { PricePolicy } from '@dfx.swiss/wallet';",
      "a.ts:1: uses PricePolicy of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import { Blocklists } from '@dfx.swiss/wallet';",
      "a.ts:1: uses Blocklists of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import { PasskeyAuth } from '@dfx.swiss/wallet';",
      "a.ts:1: uses PasskeyAuth of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import { SparkWallet } from '@dfx.swiss/wallet';",
      "a.ts:1: uses SparkWallet of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import * as wallet from '@dfx.swiss/wallet';",
      "a.ts:1: imports all of '@dfx.swiss/wallet', not only its allowed names",
    ],
    [
      'a.ts',
      "import { EsploraClient } from '@dfx.swiss/wallet/dist/providers/esplora';",
      "a.ts:1: uses EsploraClient of '@dfx.swiss/wallet/dist/providers/esplora', not wallet-api",
    ],
    // The Trezor Connect exception holds only in src/hardware/: a wallet file reaches no signer itself.
    [
      'passkey-hardware-page.tsx',
      "import { TrezorSigner } from '@dfx.swiss/wallet/hardware/trezor';",
      "passkey-hardware-page.tsx:1: uses TrezorSigner of '@dfx.swiss/wallet/hardware/trezor', not wallet-api",
    ],
    [
      'passkey-hardware-page.tsx',
      "const m = await import('@trezor/connect-web');",
      "passkey-hardware-page.tsx:1: imports '@trezor/connect-web', which is not an allowed package for the wallet",
    ],
    [
      'passkey-desk.tsx',
      "import { BitcoinSend } from '@dfx.swiss/wallet';",
      "passkey-desk.tsx:1: uses BitcoinSend of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'passkey-evm-payment.ts',
      "import { EvmSend } from '@dfx.swiss/wallet';",
      "passkey-evm-payment.ts:1: uses EvmSend of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'passkey-evm-send.tsx',
      "import { WALLET_EVM_NETWORK_IDS } from '@dfx.swiss/core';",
      "passkey-evm-send.tsx:1: uses WALLET_EVM_NETWORK_IDS of '@dfx.swiss/core', not wallet-api",
    ],
    // The Spark names stay in their files: the session is built in wallet-client.ts only, the hook is used in
    // passkey-spark.tsx only.
    [
      'passkey-spark.tsx',
      "import { SparkDeviceSession } from '@dfx.swiss/wallet';",
      "passkey-spark.tsx:1: uses SparkDeviceSession of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'passkey-desk.tsx',
      "import { sparkNetworkOf } from '@dfx.swiss/wallet';",
      "passkey-desk.tsx:1: uses sparkNetworkOf of '@dfx.swiss/wallet', not wallet-api",
    ],
    // The SSP and the operators of a local Spark network: the wallet takes them from no server, in no file.
    [
      'wallet-client.ts',
      "import { sparkLocalOperatorsOf } from '@dfx.swiss/wallet';",
      "wallet-client.ts:1: uses sparkLocalOperatorsOf of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'wallet-client.ts',
      "import { sparkLocalSspOf } from '@dfx.swiss/wallet';",
      "wallet-client.ts:1: uses sparkLocalSspOf of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'passkey-desk.tsx',
      "import { useSparkWallet } from '@dfx.swiss/react';",
      "passkey-desk.tsx:1: uses useSparkWallet of '@dfx.swiss/react', not wallet-api",
    ],
    [
      'passkey-spark.tsx',
      "import { SparkWalletStore } from '@dfx.swiss/react';",
      "passkey-spark.tsx:1: uses SparkWalletStore of '@dfx.swiss/react', not wallet-api",
    ],
    // The package's answer for a row of the open sends is read in passkey-spark-open.tsx only.
    [
      'passkey-spark-send.tsx',
      "import { sparkSendResume } from '@dfx.swiss/core';",
      "passkey-spark-send.tsx:1: uses sparkSendResume of '@dfx.swiss/core', not wallet-api",
    ],
    // A nested wallet file resolves its relative imports from its own folder.
    [
      'passkey-net/index.ts',
      "import { useApi } from '../../../../hooks/api.hook';",
      "passkey-net/index.ts:1: imports '../../../../hooks/api.hook', which is not an allowed module for the wallet",
    ],
  ])('reports %s %s', (file, text, violation) => {
    expect(findViolations(file, text)).toContain(violation);
  });

  it.each([
    ['a.ts', "import { useWalletApi } from '@dfx.swiss/react';"],
    ['wallet-client.ts', "import { DfxHttpClient, WalletApi } from '@dfx.swiss/core';"],
    ['a.ts', "import type { DfxApiClient } from '@dfx.swiss/core';"],
    ['a.ts', "const link = 'https://mempool.space/tx/';"],
    ['passkey-dfx-account.ts', "import { Blockchain, useAuthContext, useSessionContext } from '@dfx.swiss/react';"],
    ['passkey-dfx-account.ts', "import { useApi } from '@dfx.swiss/react';\nconst { call } = useApi();"],
    ['passkey-dfx-account.ts', "import { WalletType, useWalletContext } from '../../../contexts/wallet.context';"],
    ['passkey-desk.tsx', "import { useSettingsContext } from '../../../contexts/settings.context';"],
    ['passkey-desk.tsx', "import PasskeyTxDetail from './passkey-tx-detail';"],
    ['passkey-desk.tsx', "import type { Fiat } from '../../../hooks/blockchain-balance.hook';"],
    ['a.ts', "import { useEffect } from 'react';"],
    ['a.ts', "import { useParams } from 'react-router-dom';"],
    ['a.ts', "import BigNumber from 'bignumber.js';"],
    ['a.ts', "import { checkPasskeyPlatform } from '@dfx.swiss/wallet';"],
    ['a.ts', "import { StyledButton } from '@dfx.swiss/react-components';"],
    ['a.ts', "import type { Alchemy } from 'alchemy-sdk';"],
    ['a.ts', "import { useWalletApi } from '@dfx.swiss/react/dist/index';"],
    ['a.ts', 'const m = await import(`./passkey-desk`);'],
    ['a.ts', "import { type Alchemy } from 'alchemy-sdk';"],
    ['a.ts', "import { type EsploraClient } from '@dfx.swiss/wallet';"],
    ['a.ts', "import { RP_IDS, type KeyRing } from '@dfx.swiss/wallet';"],
    ['wallet-client.ts', "import { BitcoinSend, WalletApiAuth } from '@dfx.swiss/wallet';"],
    ['wallet-client.ts', "import { EvmSend, emailEvmConfirmer } from '@dfx.swiss/wallet';"],
    ['passkey-evm-receive.tsx', "import { WALLET_EVM_NETWORK_IDS } from '@dfx.swiss/core';"],
    ['wallet-client.ts', "import { SparkDeviceSession, sparkNetworkOf } from '@dfx.swiss/wallet';"],
    ['passkey-spark.tsx', "import { useSparkWallet } from '@dfx.swiss/react';"],
    ['passkey-spark-open.tsx', "import { sparkSendResume } from '@dfx.swiss/core';"],
    ['passkey-spark-send.tsx', "import { sparkSendSizeError } from '@dfx.swiss/core';"],
    ['passkey-spark-send.tsx', "import { sparkSendSwapError } from '@dfx.swiss/core';"],
    ['passkey-spark.tsx', "import { sparkStateSignError } from '@dfx.swiss/core';"],
    ['a.ts', "import { x } from './passkey-net';"],
    ['a.ts', "import { x } from './passkey-net/index';"],
    ['passkey-net/index.ts', "import { x } from '../passkey-desk';"],
    ['a.ts', 'const frame = window[0];'],
    ['passkey-x.tsx', 'const a = <img src="/logo.svg" alt="" />;'],
    ['passkey-x.tsx', 'const a = <video ref={videoRef} autoPlay muted playsInline />;'],
    ['a.ts', "const t = document.createElement('textarea');"],
    ['a.ts', 'setTimeout(() => done(), 0);'],
    ['a.ts', 'const { crypto } = globalThis;'],
    ['a.ts', "export { type Alchemy } from 'alchemy-sdk';"],
    ['a.ts', "import { x } from './passkey-desk.tsx';"],
    ['passkey-x.tsx', 'const a = <img srcSet="/a.png 1x, /b.png 2x" alt="" />;'],
    ['passkey-x.tsx', 'const a = <img srcSet="data:image/png;base64,iVBORw0KGgo= 1x, /b.png 2x" alt="" />;'],
    ['passkey-x.tsx', 'const a = <img srcSet=",, /a.png,,  " alt="" />;'],
    ['passkey-x.tsx', 'const a = <img srcSet="/a.png calc(1,2), /b.png 2x" alt="" />;'],
    ['a.ts', 'window.setTimeout(() => done(), 0);'],
    ['a.ts', "stream.write('x');"],
    ['a.ts', 'const f: Function = () => undefined;'],
    ['a.ts', 'const o = { ...options };'],
    ['a.ts', "import { x } from './wallet-client.web';"],
    ['a.ts', "import { useBalance } from './passkey-balance.hook';"],
    ['passkey-x.tsx', 'const a = <img src="data:image/png;base64,iVBORw0KGgo=" alt="" />;'],
    ['passkey-x.tsx', "const a = <input {...register('amount')} />;"],
    ['a.ts', "const t = document.createElement('input');"],
    ['a.ts', 'type Image = { url: string };'],
    ['a.ts', 'if (x instanceof Function) x();'],
    ['a.ts', 'const kind = x.constructor.name;'],
    ['a.ts', 'const id = setTimeout(() => done(), 0); clearTimeout(id);'],
    ['a.ts', 'const plain = v.constructor == Object;'],
    ['a.ts', 'const file = (await handle.open()).write(bytes);'],
    ['wallet-client.ts', "import { WalletApi } from '@dfx.swiss/core';\nconst ok = x instanceof WalletApi;"],
  ])('accepts %s %s', (file, text) => {
    expect(findViolations(file, text)).toEqual([]);
  });

  it('checks every wallet file: other extensions and subfolders of a wallet name included', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wallet-files-'));
    try {
      mkdirSync(join(dir, 'passkey-net'));
      for (const name of [
        'passkey-net/index.ts',
        'passkey-net/package.json',
        'passkey-x.js',
        'passkey-z.jsx',
        'passkey-m.mjs',
        'passkey-c.cjs',
        'passkey-y.d.ts',
        'passkey-w.json',
        'connect-ledger.tsx',
        'wallet-client.ts',
        // webpack may resolve `./wallet-client` to a platform file such as `wallet-client.web.ts`.
        'wallet-client.web.ts',
      ]) {
        writeFileSync(join(dir, name), '');
      }
      mkdirSync(join(dir, 'other'));
      writeFileSync(join(dir, 'other', 'inner.ts'), '');
      // A symbolic link is not read: webpack would resolve imports from its target.
      symlinkSync(join(dir, 'other'), join(dir, 'passkey-link'));
      symlinkSync(join(dir, 'other', 'inner.ts'), join(dir, 'passkey-file.ts'));
      expect(walletFiles(dir).sort()).toEqual([
        'passkey-c.cjs',
        'passkey-m.mjs',
        'passkey-net/index.ts',
        'passkey-x.js',
        'passkey-z.jsx',
        'wallet-client.ts',
        'wallet-client.web.ts',
      ]);
      expect(walletNonSourceFiles(dir).sort()).toEqual([
        'passkey-file.ts',
        'passkey-link',
        'passkey-net/package.json',
        'passkey-w.json',
        'passkey-y.d.ts',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(governedModule('./passkey-net.js')).toBe('wallet:passkey-net');
    expect(governedModule('./passkey-net/index.ts')).toBe('wallet:passkey-net');
    expect(governedModule('./connect-ledger')).toBe('wallet:connect-ledger');
    expect(findViolations('a.ts', "import { x } from './connect-ledger';")).toEqual([
      "a.ts:1: imports './connect-ledger' from the wallet folder, which is not a wallet file",
    ]);
  });

  it('does not report `import {} from` as type-only: it loads the module', () => {
    expect(findViolations('a.ts', "import {} from 'alchemy-sdk';")).toEqual([
      "a.ts:1: imports 'alchemy-sdk', which is not an allowed package for the wallet",
    ]);
  });
});
