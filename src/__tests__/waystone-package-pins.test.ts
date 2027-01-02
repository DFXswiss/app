import { readFileSync } from 'fs';
import { join } from 'path';

// The Waystone network of the wallet (passkey-waystone.tsx, src/util/waystone-wallet.ts), the wallet's Bitcoin networks
// and its Lightning on Spark run the published package bytes of @dfx.swiss/wallet 2.0.0-beta.48, @dfx.swiss/core
// 2.0.0-beta.74 and @dfx.swiss/react 2.0.0-beta.74. Wallet 2.0.0-beta.48 (`gitHead` 5e5bfa80) asks wallet-api before
// the signature whether a prepared Bitcoin payment can still be sent and no longer reads this device's clock for it
// (DFXswiss/packages#451). Core and react 2.0.0-beta.74 (their `gitHead` c1b3dd0f) are the release of
// DFXswiss/packages#491: the calls of a buy and a sell order take a token of their own, which the orders of EVM assets
// use (evm-orders.hook.ts). Since 2.0.0-beta.65 (DFXswiss/packages#480) react's language, fiat, asset, user and bank
// account contexts repeat their one load after a network error or a 5xx answer, at most five more times after pauses of
// 1, 2, 4, 8 and 15 s, never after a 4xx; nothing else differs from 2.0.0-beta.63 but comments and versions. Core and
// react 2.0.0-beta.63 before them (their `gitHead` cd5790b8) brought the support ticket type
// `SupportIssueType.SECURITY_ISSUE` (DFXswiss/packages#472). Core and react 2.0.0-beta.56 before them were the release
// of DFXswiss/packages#471 (their `gitHead` ea2236d8): `AuthWalletType.WEB_WALLET`, the wallet type the passkey wallet
// names at its DFX sign-in (wallet-type-capability.util.ts). Core and react 2.0.0-beta.54 before them are the release
// of DFXswiss/packages#468 (their `gitHead` 27114649): the status of a login address and the sign-in that adds one to
// exactly one account (`addressStatus`, `accountId` and `token` of `authenticate`); they keep what core and react
// 2.0.0-beta.48 had for that question (`bitcoinCheckPrepare`, `checkBitcoinSend`, `reason` of a refusal), and so do
// 2.0.0-beta.74. Core 2.0.0-beta.43 (`gitHead` a60d0915) before them has the ids of the six EVM networks
// (`WALLET_EVM_NETWORK_IDS`, DFXswiss/packages#454), which Receive names; the ranges of wallet (core ^2.0.0-beta.48)
// and react (core ^2.0.0-beta.74) take core 2.0.0-beta.74 as the one copy. Wallet 2.0.0-beta.37 and react
// 2.0.0-beta.26 (core ^2.0.0-beta.23) before them were the release of DFXswiss/packages#446 (release commit bd627712,
// their `gitHead`): the payment of an OpenCryptoPay link. The versions
// between these and the ones below also brought the DFX swap a payment names, the cancel of a Lightning send before the
// yes (`cancelSend` of `useSparkWallet`, DFXswiss/packages#441), the long poll of its status (#434), the direct check
// of a scanned payment during the confirmation (#435), the signers of own keys on @bitboxswiss/bitbox-api, and the EVM
// signer, which the app does not offer yet. The signers of own keys are the device account of /wallet/hardware
// (DFXswiss/packages#439: the BitBox02 signer, the send of an xpub wallet, the receive address the device derives
// itself, `walletDeviceChallenge` and `bindWalletDevice`) and the 2-of-3 wallets of own keys under /wallet/ultra
// (DFXswiss/packages#440: the descriptor, the BitBox02 and the open wallet as signers, the send in the wallet,
// `ultraDescriptorChallenge` and `ultraDeleteDescriptor`), which the app uses.
// Core 2.0.0-beta.43 (`gitHead` a60d0915) brought the ids of the six EVM networks (`WALLET_EVM_NETWORK_IDS`,
// DFXswiss/packages#454), which Receive names. React has the calls of the asset page (`getAssetPrice`,
// `getAssetPriceHistory`, `getAssetPosition`, DFXswiss/packages#445) since 2.0.0-beta.23 (`gitHead` e6e34b2a).
// Before them, wallet 2.0.0-beta.14 was the release of DFXswiss/packages#410 (merge
// 94366d2b, release commit 2bb56c59, its `gitHead`): a sign-in may start without a click when the caller asks for it
// (`withoutUserActivation`, the prompt /wallet opens by itself). Since 2.0.0-beta.5 it also has the check between the
// passkey confirmation and the signature (DFXswiss/packages#405) and the parallel answers to the public-key requests of
// one poll (DFXswiss/packages#400).
// Core 2.0.0-beta.19 and react 2.0.0-beta.22 (core ^2.0.0-beta.19) were the release of DFXswiss/packages#443 (their
// `gitHead` 1db70e23): the portfolio by asset (`WalletPortfolioHolding`, the optional `WalletPortfolio.holdings`), the
// asset of a registry entry (`WalletRegistryAsset.asset`) and the portfolio source `spark`. They differ from core
// 2.0.0-beta.18 and react 2.0.0-beta.21 before them, built from the base of that pull request (`gitHead` e1110ee7),
// only in these type declarations. The releases between the earlier pins and these added calls and types for wallets of
// own keys and BitBox02 accounts (the key proof that binds an xpub wallet or a key set to the account,
// `getWalletDeviceChallenge`, `bindWalletDevice`, `getUltraDescriptorChallenge`, `deleteUltraDescriptor`, a prepare
// request of a device), the next receive address of a wallet (`WalletReceive`) and a long poll of a Spark send that an
// `AbortSignal` ends; a failed asset list of react's asset context is logged and keeps the list loaded before, so it is
// no uncaught error; and `useSparkWallet` cancels a Lightning send whose view closes before the user's yes
// (`cancelSend`), whose `cancelled` callback wallet reads since 2.0.0-beta.28. Core 2.0.0-beta.13 and react 2.0.0-beta.15
// (core ^2.0.0-beta.13) before them were the release of DFXswiss/packages#423 (their
// `gitHead` d50e51a1): the calls of the key pair login (`getInviteConfig`, `requestKeyPairChallenge`,
// `signInWithKeyPair`) with their types, and `AccountMergePreview.loginKey`. Against core 2.0.0-beta.9 and react
// 2.0.0-beta.11 before them their code differed besides only in `Blockchain`, which no longer names Arweave
// (DFXswiss/packages#417), and in react's exports of types as types. Those were the release of
// DFXswiss/packages#402 (their `gitHead` 9487fa77): the list of every history API key of the account and
// the delete of the chosen one (`getKeysCT`, `deleteChosenKeyCT`, `ApiKeyInfo`, `ApiKeyType`, used by the CoinTracking
// screen). They keep core 2.0.0-beta.8 and react 2.0.0-beta.10 (core ^2.0.0-beta.8) before them, the release of
// DFXswiss/packages#359 (`gitHead` a846826c of both): the types of the tax self-certification
// (`TaxTinRequirement`, `Country.tinIndividual` and `tinEntity` in place of `tinRequired`,
// `KycTaxResidenceEntry.noTin`) and the reason `TaxResidenceNeeded` of a transaction and of the AML check; their type
// declarations differ from core 2.0.0-beta.7 and react 2.0.0-beta.9 in nothing else. Wallet 2.0.0-beta.10 (`gitHead`
// 03058e2e) before 2.0.0-beta.14 was the release of DFXswiss/packages#405: BitcoinSend re-checks the prepared transaction on the device right
// before the signature (`prepare-expired`, `prepare-changed`, `send-cancelled`), signs a frozen copy of what was shown,
// and awaits the caller's `beforeSign` (`sign-check-refused`); it needed core ^2.0.0-beta.7.
// It kept wallet 2.0.0-beta.5, the release of DFXswiss/packages#399 (merge 856f5597, release commit 1aadb501):
// the device pays a Lightning address whose LNURL pay request names its callback on another public https host (LUD-06;
// Wallet of Satoshi answers on walletofsatoshi.com with a callback on livingroomofsatoshi.com). React 2.0.0-beta.9
// (core ^2.0.0-beta.7) before it was the release of
// DFXswiss/packages#404 (release commit 2da17a7a, its `gitHead`): a call refused with 401 goes out again only with a
// refreshed session of the same account (sdk-api-resend-account.test.ts), which react 2.0.0-beta.56 keeps; its code
// differs from 2.0.0-beta.3 only in hooks/api.hook. Core 2.0.0-beta.7 (`gitHead` f7595fac) had the code of
// 2.0.0-beta.4 and differed only in its version; core moves with react and stays one copy for wallet and react. React
// 2.0.0-beta.3 before it was the release of
// DFXswiss/packages#398 (the typed network availability of GET /v1/wallet/config, `walletNetworkAvailability` and
// `isWalletNetworkEnabled` of core, and the wallet's address registration only for the networks wallet-api enables),
// release commit 7714be8c, which wallet, core and react keep. It follows the release 6b57230 (wallet 2.0.0-beta.2, core and react 2.0.0-beta.1) and so keeps DFXswiss/packages#380
// (Lightning on Spark with scan to pay), and it keeps Mutinynet, the hosted network mapping, the KeyRing sibling and
// the typed wallet settings of DFXswiss/packages#393. The wallet's dependency
// @dfx.swiss/waystone 0.2.0-beta.4 is the release of 48e96ee. Waystone keeps the triple identity of DFX test network v2
// (WaystoneTripleWallet, DFXswiss/packages#392). The lock file pins each to its registry tarball by its SHA-512 (npm ci
// refuses a tarball with other bytes). The values below are the registry's `dist.integrity` of these versions, as npm
// wrote them into the lock file (waystone on 2026-12-21, wallet on 2026-12-31, core and react on 2027-01-02 with
// DFXswiss/packages#491) and as the SHA-512 of the downloaded archives confirms; a change of a pin or of its bytes
// shows here as a failing test, never silently.

const ROOT = join(__dirname, '..', '..');

const PINS = [
  {
    name: '@dfx.swiss/wallet',
    version: '2.0.0-beta.48',
    direct: true,
    integrity: 'sha512-2DoKdOPcnnTeGPbieU2TqY4YHdMIohS5zZUG/ezeM7VRgLJmOa4LQC9ECkxdfGdllMzlSn1AyKQKCICiHc3EKg==',
  },
  {
    name: '@dfx.swiss/core',
    version: '2.0.0-beta.74',
    direct: true,
    integrity: 'sha512-vwITSuaWzki9CwSmBlFr7bz0qBGrWSyGhippidPaeSQulwsPjGTvK42e+uZLrq/kFqH5baIsvW80UHEgli+SQA==',
  },
  {
    name: '@dfx.swiss/react',
    version: '2.0.0-beta.74',
    direct: true,
    integrity: 'sha512-RMkqRLqQTAAADMStj2X7ZrFjD7ysM7hUB12PGa/bKaznDLC18cHPvlZysW3kyycMo4h33hdYiJsz16tohSsfyw==',
  },
  {
    name: '@dfx.swiss/waystone',
    version: '0.2.0-beta.4',
    direct: false,
    integrity: 'sha512-ZIapSbpsXwmwnSRwsIM6c99xuG53Ab8RoLyYt3G7vTNdh7gDmMyrUv80TPYkaBxycB6+71U90ipMIaec9OIXNg==',
  },
];

type LockEntry = { version?: string; resolved?: string; integrity?: string };

const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>;
};
const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
  packages: Record<string, LockEntry>;
};

/** Every entry of the lock file for the package, wherever npm placed it. */
function lockEntries(name: string): [string, LockEntry][] {
  return Object.entries(lock.packages).filter(
    ([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`),
  );
}

describe('the pinned package bytes of the Waystone network', () => {
  it.each(PINS)(
    'pins $name $version to its registry tarball and its SHA-512',
    ({ name, version, direct, integrity }) => {
      if (direct) {
        expect(manifest.dependencies[name]).toBe(version);
      } else {
        expect(manifest.dependencies[name]).toBeUndefined();
      }
      const entries = lockEntries(name);
      // One copy of each: the dependency ranges of wallet, core and react resolve to one copy of each package.
      expect(entries).toHaveLength(1);
      const tarball = `https://registry.npmjs.org/${name}/-/${name.split('/')[1]}-${version}.tgz`;
      for (const [, entry] of entries) {
        expect({ version: entry.version, resolved: entry.resolved, integrity: entry.integrity }).toEqual({
          version,
          resolved: tarball,
          integrity,
        });
      }
    },
  );

  it('installs the waystone and core versions the wallet package depends on', () => {
    const [[, wallet]] = lockEntries('@dfx.swiss/wallet') as [
      string,
      LockEntry & { dependencies?: Record<string, string> },
    ][];
    expect(wallet.dependencies?.['@dfx.swiss/waystone']).toBe('^0.2.0-beta.4');
    expect(wallet.dependencies?.['@dfx.swiss/core']).toBe('^2.0.0-beta.48');
  });

  it('installs the core version the react package depends on', () => {
    const [[, react]] = lockEntries('@dfx.swiss/react') as [
      string,
      LockEntry & { dependencies?: Record<string, string> },
    ][];
    expect(react.dependencies?.['@dfx.swiss/core']).toBe('^2.0.0-beta.74');
  });
});
