import { useContext, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeyAssetList, { type AssetAddresses } from './passkey-asset-list';
import { historyItems } from './passkey-bitcoin';
import { GlassDesignContext } from './passkey-glass/context';
import { NETWORK_LABELS, networkIdOf, NO_NETWORK, type WalletNetwork } from './passkey-network-mode';
import {
  MUTINYNET_READ_FAILED,
  NETWORK_UNAVAILABLE,
  PasskeyTestnetNotice,
  useMutinynetAccount,
  type MutinynetRead,
  type MutinynetState,
} from './passkey-network-receive';
import type { HoldingRow } from './passkey-portfolio';
import type { OpenPasskey } from './passkey-session';
import PasskeyWalletHistory, { type PasskeyTx } from './passkey-wallet-history';
import { WaystoneNetworkSource, type WaystoneNetwork } from './passkey-waystone';

// Testnet of Expert mode (switch walletExpertMode) on the wallet's one home page: the same asset list and the same
// history as Mainnet. The list has one row per asset, never one per network (owner's rule: a balance is listed by asset,
// never by blockchain): the test coins of `holdings` as wallet-api sums and names them (testHoldingRows). One adapter per
// test network feeds the rest: Bitcoin Testnet (Mutinynet), read on BitcoinMutinynet with the sibling key ring of the
// session's seed (wallet-client.ts mutinynetAccount), and Waystone, the official public test network of waystone.info
// (passkey-waystone.tsx, the wallet and protocol of #2314). An adapter gives its rows of the common history, the wallet's
// address in the details of an asset, and a notice without an amount while its network is not available or failed, so
// one network failing never touches the other one. Its balance is never shown or added here: a network that holds coins
// no holding names yet makes the list say that it is not complete. Receive and Send are the wallet's own buttons above,
// as on Mainnet; the one generic warning of Testnet shows once. Only the test networks wallet-api offers count
// (`networks` of GET /v1/wallet/config, networksOf): a network it does not offer has no notice and no history and is
// never read; with none the page says that no network is available.

// Said under the list while a network holds coins that no holding of wallet-api names yet.
export const TESTNET_INCOMPLETE = 'Some of your test coins are not in this list yet.';

// The block explorer of Mutinynet, the only one the wallet links for it.
export const MUTINYNET_EXPLORER_URL = 'https://mutinynet.com/';

const HASH = /^[0-9a-f]{64}$/i;

export function mutinynetExplorerLink(txid: string | undefined): string | undefined {
  return txid && HASH.test(txid) ? `${MUTINYNET_EXPLORER_URL}tx/${txid}` : undefined;
}

type Translate = (key: string, params?: Record<string, string>) => string;

// What the home page takes from the adapter of one test network. Texts are translated.
interface TestNetwork {
  network: WalletNetwork;
  state: 'loading' | 'ready' | 'unavailable' | 'error';
  // ready: whether the wallet holds coins there; how many is wallet-api's answer (`holdings`).
  holdsCoins?: boolean;
  // ready: the wallet's address there, for the details of an asset.
  address?: string;
  // unavailable or error: why; ready: that its updates are delayed.
  detail?: string;
  // error, or ready with delayed updates: Try again.
  onRetry?: () => void;
}

type WaystoneReady = Extract<WaystoneNetwork, { status: 'ready' }>;

function mutinynetNetwork(state: MutinynetState | undefined, t: Translate): TestNetwork {
  const network = 'mutinynet';
  if (!state || state.status === 'unavailable') {
    return { network, state: 'unavailable', detail: t(NETWORK_UNAVAILABLE, { network: t(NETWORK_LABELS[network]) }) };
  }
  if (state.status === 'loading') return { network, state: 'loading' };
  if (state.status === 'error') {
    return { network, state: 'error', detail: t(MUTINYNET_READ_FAILED), onRetry: state.retry };
  }
  return { network, state: 'ready', holdsCoins: state.account.balanceSats > 0, address: state.account.address };
}

function waystoneNetwork(waystone: WaystoneNetwork, t: Translate): TestNetwork {
  const network = 'waystone';
  if (waystone.status === 'unavailable') {
    return { network, state: 'unavailable', detail: t(NETWORK_UNAVAILABLE, { network: t(NETWORK_LABELS[network]) }) };
  }
  if (waystone.status === 'loading') return { network, state: 'loading' };
  // wallet-api's wait, where it named one, as the Waystone wallet of #2314 says it.
  const said = ({ text, retryAfter, retry }: NonNullable<WaystoneReady['delayed']>) => {
    const wait =
      retryAfter !== undefined
        ? ` ${t('Please try again in {{seconds}} seconds.', { seconds: String(retryAfter) })}`
        : '';
    return { detail: `${t(text)}${wait}`, onRetry: retry };
  };
  if (waystone.status === 'error') return { network, state: 'error', ...said(waystone) };
  return {
    network,
    state: 'ready',
    // Updates are late: the last known balance and history stay, and the notice says so.
    ...(waystone.delayed && said(waystone.delayed)),
    holdsCoins: waystone.confirmedSats > 0 || waystone.unconfirmedSats > 0,
    address: waystone.address,
  };
}

// The registry network of a test network, as the parts of a holding name it.
function testNetworkId(network: WalletNetwork): string {
  // The session's Bitcoin chain decides only the id of Bitcoin Onchain, which is no test network.
  return networkIdOf(network, 'mainnet');
}

// The asset list of Testnet: wallet-api's holdings of test coins. An empty answer says that there are no assets only once
// every network answered and none holds a coin; while one still loads the list does too, and otherwise it says that the
// assets are not available.
function TestnetAssetList({
  rows,
  failed,
  networks,
  onCopyAddress,
}: {
  rows?: HoldingRow[];
  failed?: boolean;
  networks: TestNetwork[];
  onCopyAddress?: (address: string) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t: Translate = (key, params) => translate('screens/home', key, params);
  const ready = networks.filter((item) => item.state === 'ready');
  const listed = new Set(rows?.flatMap((row) => row.networks?.map((network) => network.id) ?? []));
  const incomplete = ready.some((item) => item.holdsCoins && !listed.has(testNetworkId(item.network)));
  const settled = rows?.length !== 0 || (ready.length === networks.length && !incomplete);
  const loading = networks.some((item) => item.state === 'loading');
  // The address of each network the adapters answered, by the network itself: the test networks share none.
  const addressOn = (id: string) => ready.find((item) => testNetworkId(item.network) === id);
  const addresses: AssetAddresses | undefined = onCopyAddress && {
    keyOf: (id) => addressOn(id) && id,
    read: (id) => {
      const { network, address } = addressOn(id) as TestNetwork;
      return { label: t(NETWORK_LABELS[network]), address: address as string };
    },
    onCopy: onCopyAddress,
  };
  return (
    <>
      <PasskeyAssetList
        rows={settled ? rows : undefined}
        failed={settled ? failed : !loading}
        currency="CHF"
        balancesOnly
        addresses={addresses}
      />
      {rows && rows.length > 0 && incomplete && (
        <p role="status" data-testid="passkey-testnet-incomplete" className="mt-2 px-4 text-sm text-dfxGray-800">
          {t(TESTNET_INCOMPLETE)}
        </p>
      )}
    </>
  );
}

// The notice of a test network that is not available, failed or is late, beside the list as PasskeySparkNotice: no amount.
function NetworkNotice({ item }: { item: TestNetwork }): JSX.Element {
  const { translate } = useSettingsContext();
  const t: Translate = (key, params) => translate('screens/home', key, params);
  return (
    <section
      aria-label={t(NETWORK_LABELS[item.network])}
      data-testid="passkey-testnet-network-notice"
      data-network={item.network}
      data-state={item.state}
      className="mt-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[16px] bg-dfxGray-300 px-4 py-3">
        <div className="min-w-0 flex-[1_1_12rem]">
          <b className="font-semibold">{t(NETWORK_LABELS[item.network])}</b>
          <p
            role={item.state === 'error' ? 'alert' : 'status'}
            className={`text-sm leading-[1.43] ${item.state === 'error' ? 'text-dfxRedBlue-400' : 'text-dfxBlue-400'}`}
          >
            {item.detail}
          </p>
        </div>
        {item.onRetry && (
          <button
            type="button"
            onClick={item.onRetry}
            className="min-h-11 shrink-0 rounded-[12px] border border-dfxGray-500 bg-white px-3 text-sm font-semibold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
          >
            {t('Try again')}
          </button>
        )}
      </div>
    </section>
  );
}

// The rows of Mutinynet in the common history, each with its transaction on mutinynet.com.
export function mutinynetHistory(state: MutinynetState | undefined, t: Translate, locale: string): PasskeyTx[] {
  if (state?.status !== 'ready') return [];
  const network = t(NETWORK_LABELS.mutinynet);
  return historyItems(state.account.history ?? [], t, locale).map((tx) => ({
    ...tx,
    network,
    networkKey: 'mutinynet',
    href: mutinynetExplorerLink(tx.txid),
  }));
}

// The common history of Testnet: the rows of every test network in one list, the pending ones first, then the others in
// their networks' order (newest first within each network, as each adapter lists them).
export function testnetHistory(...lists: PasskeyTx[][]): PasskeyTx[] {
  const all = lists.flat();
  return [...all.filter((tx) => tx.pending), ...all.filter((tx) => !tx.pending)];
}

export const TESTNET_LABEL = 'Testnet · coins without value';

// The one warning of Testnet on the home page: a short label below the card in the glass design, else the sentence that
// Receive and Send show in both designs.
function HomeNotice({ networks }: { networks: readonly WalletNetwork[] }): JSX.Element {
  const { translate } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  if (!glass) return <PasskeyTestnetNotice networks={networks} className="mt-4 px-4" />;
  return (
    <p role="note" data-testid="passkey-testnet-notice" className="passkey-testnet-label">
      {translate('screens/home', TESTNET_LABEL)}
    </p>
  );
}

function MutinynetSource({
  read,
  children,
}: {
  read: MutinynetRead;
  children: (state: MutinynetState) => JSX.Element;
}): JSX.Element {
  return children(useMutinynetAccount(read));
}

export default function PasskeyTestnetAssets({
  open,
  walletApi,
  online,
  networks,
  rows,
  failed,
  mutinynet,
  onCopyAddress,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  online: boolean;
  // The test networks wallet-api offers (networksOf): a network it does not offer has no notice, no history and
  // no read.
  networks: readonly WalletNetwork[];
  // wallet-api's holdings of test coins (testHoldingRows); undefined while they load, after a failure (`failed`), or where
  // wallet-api answers none.
  rows?: HoldingRow[];
  failed?: boolean;
  // Mutinynet of the unlocked wallet (wallet-client.ts mutinynetAccount); absent: not available (locked, Bitcoin off).
  mutinynet?: MutinynetRead;
  // Copy of an address of an expanded row, as the desk copies every address of its asset list.
  onCopyAddress?: (address: string) => void;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t: Translate = (key, params) => translate('screens/home', key, params);
  const withMutinynet = networks.includes('mutinynet');
  const withWaystoneNetwork = networks.includes('waystone');
  if (networks.length === 0) {
    return (
      <section data-testid="passkey-testnet" className="contents">
        <HomeNotice networks={networks} />
        <p role="status" data-testid="passkey-no-network" className="mt-6 px-4 text-center text-base text-dfxGray-800">
          {t(NO_NETWORK)}
        </p>
      </section>
    );
  }
  const view = (mutinynetState: MutinynetState | undefined, waystone: WaystoneNetwork) => {
    const items = networks.map((network) =>
      network === 'mutinynet' ? mutinynetNetwork(mutinynetState, t) : waystoneNetwork(waystone, t),
    );
    return (
      // data-networks: the state of each network for the tests, which no row of the page names.
      <section
        data-testid="passkey-testnet"
        data-networks={items.map((item) => `${item.network}=${item.state}`).join(' ')}
        className="contents"
      >
        <HomeNotice networks={networks} />
        <TestnetAssetList rows={rows} failed={failed} networks={items} onCopyAddress={onCopyAddress} />
        {items
          .filter((item) => item.detail !== undefined)
          .map((item) => (
            <NetworkNotice key={item.network} item={item} />
          ))}
        <PasskeyWalletHistory
          history={{
            items: testnetHistory(
              ...networks.map((network) =>
                network === 'mutinynet'
                  ? mutinynetHistory(mutinynetState, t, locale)
                  : waystone.status === 'ready'
                    ? waystone.history
                    : [],
              ),
            ),
            hasMore: false,
          }}
        />
      </section>
    );
  };
  // Offline, and while the wallet is locked (a password account before its password unlocked the seed), nothing is read:
  // every network shows as unavailable, Receive and Send stay where they are.
  if (!online || !open.keys) return view(undefined, { status: 'unavailable' });
  // Waystone is read only where wallet-api offers it.
  const withWaystone = (state: MutinynetState | undefined) =>
    withWaystoneNetwork ? (
      <WaystoneNetworkSource key={open.token} open={open} walletApi={walletApi}>
        {(waystone) => view(state, waystone)}
      </WaystoneNetworkSource>
    ) : (
      view(state, { status: 'unavailable' })
    );
  return mutinynet && withMutinynet ? (
    <MutinynetSource key={open.token} read={mutinynet}>
      {withWaystone}
    </MutinynetSource>
  ) : (
    withWaystone(undefined)
  );
}
