import { useContext, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeyAssetList, { type NetworkAssetItem } from './passkey-asset-list';
import { formatBtc, historyItems } from './passkey-bitcoin';
import { GlassDesignContext } from './passkey-glass/context';
import { NETWORK_LABELS, NO_NETWORK, type WalletNetwork } from './passkey-network-mode';
import {
  MUTINYNET_READ_FAILED,
  NETWORK_UNAVAILABLE,
  PasskeyTestnetNotice,
  useMutinynetAccount,
  type MutinynetRead,
  type MutinynetState,
} from './passkey-network-receive';
import type { OpenPasskey } from './passkey-session';
import PasskeyWalletHistory, { type PasskeyTx } from './passkey-wallet-history';
import { WaystoneNetworkSource, type WaystoneNetwork } from './passkey-waystone';

// Testnet of Expert mode (switch walletExpertMode) on the wallet's one home page: the same asset list and the same
// history as Mainnet, fed by one adapter per test network instead of the registry: Bitcoin Testnet (Mutinynet), read on
// BitcoinMutinynet with the sibling key ring of the session's seed (wallet-client.ts mutinynetAccount), and Waystone,
// the official public test network of waystone.info (passkey-waystone.tsx, the wallet and protocol of #2314). Each row
// has its own state, so one network failing (DEV syncs no Bitcoin chain: Mutinynet answers 404 EsploraNotConfigured)
// never touches the other one. Receive and Send are the wallet's own buttons above, as on Mainnet; the one generic
// warning of Testnet shows once. The list and the history hold the test networks wallet-api offers (`networks` of GET
// /v1/wallet/config, networksOf): a network it does not offer has no row and no history and is never read; with none
// the page says that no network is available.

// The block explorer of Mutinynet, the only one the wallet links for it.
export const MUTINYNET_EXPLORER_URL = 'https://mutinynet.com/';

const HASH = /^[0-9a-f]{64}$/i;

export function mutinynetExplorerLink(txid: string | undefined): string | undefined {
  return txid && HASH.test(txid) ? `${MUTINYNET_EXPLORER_URL}tx/${txid}` : undefined;
}

type Translate = (key: string, params?: Record<string, string>) => string;

// The asset row of Mutinynet from its adapter's state.
export function mutinynetRow(state: MutinynetState | undefined, t: Translate): NetworkAssetItem {
  // As a registry row of Mainnet names its asset and network: Bitcoin on Bitcoin Testnet (Mutinynet).
  const base = { network: 'mutinynet', title: t('Bitcoin'), subtitle: t(NETWORK_LABELS.mutinynet), symbol: 'BTC' };
  const unavailable = t(NETWORK_UNAVAILABLE, { network: t(NETWORK_LABELS.mutinynet) });
  if (!state || state.status === 'unavailable') return { ...base, state: 'unavailable', detail: unavailable };
  if (state.status === 'loading') return { ...base, state: 'loading' };
  if (state.status === 'error')
    return { ...base, state: 'error', detail: t(MUTINYNET_READ_FAILED), onRetry: state.retry };
  return {
    ...base,
    state: 'ready',
    balance: formatBtc(state.account.balanceSats),
    address: { family: 'bitcoin', label: t(NETWORK_LABELS.mutinynet), address: state.account.address },
  };
}

// The asset row of Waystone from its adapter's state.
export function waystoneRow(network: WaystoneNetwork, t: Translate): NetworkAssetItem {
  // As every row names its asset and network: the asset held on Waystone is Bitcoin, with the Bitcoin icon; Waystone is
  // only its network, the caption under the name that tells it apart from Bitcoin on Bitcoin Testnet (Mutinynet).
  const base = { network: 'waystone', title: t('Bitcoin'), subtitle: t(NETWORK_LABELS.waystone), symbol: 'BTC' };
  const unavailable = t(NETWORK_UNAVAILABLE, { network: t(NETWORK_LABELS.waystone) });
  if (network.status === 'unavailable') return { ...base, state: 'unavailable', detail: unavailable };
  if (network.status === 'loading') return { ...base, state: 'loading' };
  if (network.status === 'error') {
    // wallet-api's wait, where it named one, as the Waystone wallet of #2314 says it.
    const wait =
      network.retryAfter !== undefined
        ? ` ${t('Please try again in {{seconds}} seconds.', { seconds: String(network.retryAfter) })}`
        : '';
    return { ...base, state: 'error', detail: `${t(network.text)}${wait}`, onRetry: network.retry };
  }
  return {
    ...base,
    state: 'ready',
    balance: t('{{sats}} sats', { sats: String(network.confirmedSats) }),
    address: { family: 'waystone', label: t(NETWORK_LABELS.waystone), address: network.address },
    detail:
      network.unconfirmedSats > 0
        ? t('plus {{sats}} sats not confirmed yet', { sats: String(network.unconfirmedSats) })
        : undefined,
  };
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
// Receive and Send show in both designs, there with what Waystone is wherever Testnet offers it (`waystone`).
function HomeNotice({ waystone }: { waystone?: boolean }): JSX.Element {
  const { translate } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  if (!glass) return <PasskeyTestnetNotice className="mt-4 px-4" waystone={waystone} />;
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
  mutinynet,
  onCopyAddress,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  online: boolean;
  // The test networks wallet-api offers (networksOf): a network it does not offer has no row, no history and no read.
  networks: readonly WalletNetwork[];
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
        <HomeNotice />
        <p role="status" data-testid="passkey-no-network" className="mt-6 px-4 text-center text-base text-dfxGray-800">
          {t(NO_NETWORK)}
        </p>
      </section>
    );
  }
  const view = (mutinynetState: MutinynetState | undefined, waystone: WaystoneNetwork) => (
    <section data-testid="passkey-testnet" className="contents">
      <HomeNotice waystone={withWaystoneNetwork} />
      <PasskeyAssetList
        currency="CHF"
        networkRows={networks.map((network) =>
          network === 'mutinynet' ? mutinynetRow(mutinynetState, t) : waystoneRow(waystone, t),
        )}
        onCopyAddress={onCopyAddress}
      />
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
