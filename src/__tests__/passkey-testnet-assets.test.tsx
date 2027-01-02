// Testnet of Expert mode on the wallet's one home page (passkey-testnet-assets.tsx): the same asset list and history
// components as Mainnet, one row per asset as wallet-api's holdings name it and never one per network, a notice without an
// amount for a network that is not available or failed, one common history with each network's explorer links, and the one
// generic warning of Testnet.
const mockWaystoneNetwork = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en',
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));
jest.mock('../components/home/wallet/passkey-waystone', () => ({
  WaystoneNetworkSource: ({ children }: { children: (network: unknown) => JSX.Element }) =>
    children(mockWaystoneNetwork()),
}));

import type { WalletPortfolioAsset } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps, JSX } from 'react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { resetModeState } from '../components/home/wallet/passkey-network-mode';
import { TESTNET_NOTICE, WAYSTONE_DRAFTS_NOTICE } from '../components/home/wallet/passkey-network-receive';
import type { HoldingNetwork, HoldingRow } from '../components/home/wallet/passkey-portfolio';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import PasskeyTestnetAssets, {
  mutinynetExplorerLink,
  mutinynetHistory,
  testnetHistory,
  TESTNET_INCOMPLETE,
} from '../components/home/wallet/passkey-testnet-assets';
import type { PasskeyTx } from '../components/home/wallet/passkey-wallet-history';

const SESSION = { token: 'token-1', credentialId: 'c', bitcoinNetwork: 'mainnet', keys: {} } as unknown as OpenPasskey;
// A password account before its password unlocked the seed (or any wallet after a lock): no key ring.
const LOCKED = { token: 'token-1', bitcoinNetwork: 'mainnet', password: {} } as unknown as OpenPasskey;
const TXID = 'b'.repeat(64);
const WAYSTONE_TX = 'c'.repeat(64);
const WAYSTONE_ADDRESS = 'bcrt1zwaystoneaddressofthiswallet0000';
const MUTINYNET_ADDRESS = 'tb1qmutinynetownaddress00';

const waystoneRow: PasskeyTx = {
  txid: WAYSTONE_TX,
  type: 'send',
  title: 'Sent',
  date: '12/20/2026',
  amount: '',
  direction: 'out',
  fiatValue: '',
  network: 'Bitcoin (Waystone)',
  networkKey: 'waystone',
  href: `https://waystone.info/tx/${WAYSTONE_TX}`,
};

function part(id: string, balance: string): HoldingNetwork {
  const data: WalletPortfolioAsset = {
    assetId: `${id}:BTC`,
    source: 'chain',
    balance,
    value: 100,
    state: 'synced',
    testValue: true,
  };
  return { id, name: `${id} network`, unit: { symbol: 'BTC', decimals: 8 }, part: data };
}

// Test Bitcoin as wallet-api's holding names it. Its balance is no sum of the parts, so a case proves that the row shows
// the holding.
function testBitcoin(...networks: HoldingNetwork[]): HoldingRow {
  return {
    holding: {
      asset: 'test:BTC',
      symbol: 'BTC',
      name: 'Test Bitcoin',
      decimals: 8,
      balance: '777000',
      value: 621.6,
      state: 'synced',
    },
    networks,
  };
}

const ON_BOTH = testBitcoin(part('BitcoinMutinynet', '125000'), part('Waystone', '10000'));

function list(): HTMLElement {
  return screen.getByRole('region', { name: 'Your assets' });
}

function notice(network: string): HTMLElement {
  const found = screen
    .getAllByTestId('passkey-testnet-network-notice')
    .find((item) => item.getAttribute('data-network') === network);
  if (!found) throw new Error(network);
  return found;
}

// Both test networks, as a wallet-api that offers them names them, unless a case names its own.
const BOTH = ['mutinynet', 'waystone'] as const;

const mutinynet = (balanceSats = 125000) =>
  jest.fn().mockResolvedValue({
    address: MUTINYNET_ADDRESS,
    balanceSats,
    history: [{ txid: TXID, confirmed: true, time: 1_766_000_000, netAmount: 125000, direction: 'incoming' }],
  });

async function show(props: Partial<ComponentProps<typeof PasskeyTestnetAssets>> = {}) {
  const view = render(
    <PasskeyTestnetAssets networks={BOTH} open={SESSION} walletApi={{}} online mutinynet={mutinynet()} {...props} />,
  );
  await act(async () => undefined);
  return view;
}

function waystone(confirmedSats: number, unconfirmedSats = 0) {
  return { status: 'ready', address: WAYSTONE_ADDRESS, confirmedSats, unconfirmedSats, history: [waystoneRow] };
}

beforeEach(() => {
  resetModeState();
  mockWaystoneNetwork.mockReset().mockReturnValue(waystone(10000));
});

describe('the asset list of Testnet', () => {
  it("shows one row per asset with wallet-api's balance, and names no network and no value", async () => {
    await show({ rows: [ON_BOTH] });
    const rows = within(list()).getAllByTestId('passkey-asset-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveAttribute('data-asset', 'test:BTC');
    expect(rows[0]).toHaveTextContent(/^Test Bitcoin0\.00777 BTC$/);
    expect(screen.queryByTestId('passkey-testnet-incomplete')).toBeNull();
    expect(screen.queryByTestId('passkey-testnet-network-notice')).toBeNull();
    expect(screen.getByTestId('passkey-testnet-notice')).toHaveTextContent(TESTNET_NOTICE);
    // Test coins have no value: no amount of money on the page.
    expect(screen.queryByText(/CHF|EUR|USD/)).toBeNull();
    expect(screen.queryByTestId('waystone')).toBeNull();
  });

  it.each([
    ['with its networks', BOTH],
    ['without a network', []],
  ])('has the short label in place of the sentence in the glass design, %s', async (_case, networks) => {
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyTestnetAssets networks={networks} open={LOCKED} walletApi={{}} online />
      </GlassDesignContext.Provider>,
    );
    await act(async () => undefined);
    expect(screen.getByRole('note')).toHaveTextContent('Testnet · coins without value');
    expect(screen.queryByText(TESTNET_NOTICE)).toBeNull();
  });

  it.each([
    ['with Waystone, that its rules are drafts', BOTH, ` ${WAYSTONE_DRAFTS_NOTICE}`],
    ['without Waystone, nothing about it', ['mutinynet'] as const, ''],
  ])('has the full notice without the glass design: %s', async (_case, networks, drafts) => {
    render(<PasskeyTestnetAssets networks={networks} open={LOCKED} walletApi={{}} online />);
    await act(async () => undefined);
    expect(screen.getAllByTestId('passkey-testnet-notice')).toHaveLength(1);
    expect(screen.getByTestId('passkey-testnet-notice').textContent).toBe(`${TESTNET_NOTICE}${drafts}`);
    expect(screen.queryByText('Testnet · coins without value')).toBeNull();
  });

  it('shows the balance and the address on each network only in the details of the asset', async () => {
    const onCopyAddress = jest.fn();
    await show({ rows: [ON_BOTH], onCopyAddress });
    fireEvent.click(within(list()).getByRole('button', { expanded: false }));
    const [onMutinynet, onWaystone] = screen.getAllByTestId('passkey-asset-network');
    expect(onMutinynet).toHaveTextContent(/^BitcoinMutinynet network0\.00125 BTC$/);
    expect(onWaystone).toHaveTextContent(/^Waystone network0\.0001 BTC$/);
    const panels = screen.getAllByTestId('passkey-asset-address');
    expect(panels).toHaveLength(2);
    for (const [index, label, address] of [
      [0, 'Bitcoin Testnet (Mutinynet)', MUTINYNET_ADDRESS],
      [1, 'Waystone', WAYSTONE_ADDRESS],
    ] as const) {
      expect(panels[index]).toHaveTextContent(label);
      expect(within(panels[index]).getByTitle(address)).toBeInTheDocument();
      fireEvent.click(within(panels[index]).getByRole('button', { name: `Copy address ${label}` }));
      expect(onCopyAddress).toHaveBeenLastCalledWith(address);
    }
  });

  it('shows the address of a network only once its adapter answered, and none without the copy of the desk', async () => {
    mockWaystoneNetwork.mockReturnValue({ status: 'loading' });
    const view = await show({ rows: [ON_BOTH], onCopyAddress: jest.fn() });
    fireEvent.click(within(list()).getByRole('button', { expanded: false }));
    expect(screen.getAllByTestId('passkey-asset-network')).toHaveLength(2);
    expect(screen.getAllByTestId('passkey-asset-address')).toHaveLength(1);
    view.unmount();
    await show({ rows: [ON_BOTH] });
    fireEvent.click(within(list()).getByRole('button', { expanded: false }));
    expect(screen.queryByTestId('passkey-asset-address')).toBeNull();
  });

  // Until wallet-api's holdings name the coins of a network, the app shows no amount and no row of its own for them.
  it.each([
    ['confirmed', waystone(10000)],
    ['not confirmed yet', waystone(0, 500)],
  ])('says that the list is not complete while a network holds coins (%s) no holding names', async (_case, answer) => {
    mockWaystoneNetwork.mockReturnValue(answer);
    await show({ rows: [testBitcoin(part('BitcoinMutinynet', '125000'))] });
    expect(within(list()).getAllByTestId('passkey-asset-row')).toHaveLength(1);
    expect(screen.getByTestId('passkey-testnet-incomplete')).toHaveTextContent(TESTNET_INCOMPLETE);
    expect(screen.getByTestId('passkey-testnet')).not.toHaveTextContent(/sats/);
  });

  it('says nothing of the kind while the network that no holding names holds no coins', async () => {
    mockWaystoneNetwork.mockReturnValue(waystone(0));
    // A holding without networks (`networks` undefined) names none either.
    const other = { holding: { ...ON_BOTH.holding, asset: 'test:ETH', symbol: 'ETH', name: 'Test Ether' } };
    await show({ rows: [testBitcoin(part('BitcoinMutinynet', '125000')), other] });
    expect(screen.queryByTestId('passkey-testnet-incomplete')).toBeNull();
  });

  it('says that the assets are not available where no holding is a test coin but a network holds coins', async () => {
    await show({ networks: ['waystone'], rows: [] });
    expect(screen.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(screen.queryByTestId('passkey-asset-row')).toBeNull();
    expect(screen.queryByTestId('passkey-testnet-incomplete')).toBeNull();
    // The payments of the network stay in the common history.
    expect(screen.getByTestId('passkey-history-link')).toHaveAttribute('data-network', 'waystone');
  });

  it('says that there are no assets yet only once every network answered and holds none', async () => {
    mockWaystoneNetwork.mockReturnValue(waystone(0));
    const empty = await show({ rows: [], mutinynet: mutinynet(0) });
    expect(list()).toHaveTextContent('No assets yet');
    empty.unmount();
    mockWaystoneNetwork.mockReturnValue({ status: 'loading' });
    const loading = await show({ rows: [], mutinynet: mutinynet(0) });
    expect(screen.getByTestId('passkey-assets-skeleton')).toBeInTheDocument();
    loading.unmount();
    mockWaystoneNetwork.mockReturnValue({ status: 'unavailable' });
    await show({ rows: [], mutinynet: mutinynet(0) });
    expect(screen.getByTestId('passkey-assets-error')).toBeInTheDocument();
  });

  it("follows the state of wallet-api's portfolio while it has no rows", async () => {
    const loading = await show();
    expect(screen.getByTestId('passkey-assets-skeleton')).toBeInTheDocument();
    loading.unmount();
    await show({ failed: true });
    expect(screen.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
  });
});

describe('a test network that does not answer', () => {
  it('names a network that is not available beside the list, without an amount, and leaves the other one usable', async () => {
    await show({ rows: [ON_BOTH], mutinynet: jest.fn().mockResolvedValue(undefined) });
    expect(screen.getAllByTestId('passkey-testnet-network-notice')).toHaveLength(1);
    expect(notice('mutinynet')).toHaveAttribute('data-state', 'unavailable');
    expect(within(notice('mutinynet')).getByRole('status')).toHaveTextContent(
      'Bitcoin Testnet (Mutinynet) is not available for this wallet right now.',
    );
    expect(within(notice('mutinynet')).queryByRole('button')).toBeNull();
    expect(screen.getByTestId('passkey-history-link')).toHaveAttribute(
      'href',
      `https://waystone.info/tx/${WAYSTONE_TX}`,
    );
  });

  it('says why a network failed, with Try again, and keeps the history of the other one', async () => {
    const retry = jest.fn();
    mockWaystoneNetwork.mockReturnValue({ status: 'error', text: 'The DFX server did not answer.', retry });
    await show({ rows: [ON_BOTH] });
    expect(notice('waystone')).toHaveAttribute('data-state', 'error');
    expect(within(notice('waystone')).getByRole('alert')).toHaveTextContent(/^The DFX server did not answer\.$/);
    fireEvent.click(within(notice('waystone')).getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
    const link = screen.getByTestId('passkey-history-link');
    expect(link).toHaveAttribute('href', `https://mutinynet.com/tx/${TXID}`);
    expect(link).toHaveAttribute('data-network', 'mutinynet');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveTextContent('Bitcoin Testnet (Mutinynet)');
  });

  it("names wallet-api's wait where it named one", async () => {
    mockWaystoneNetwork.mockReturnValue({
      status: 'error',
      text: 'The DFX server did not answer.',
      retryAfter: 30,
      retry: jest.fn(),
    });
    await show({ rows: [ON_BOTH] });
    expect(within(notice('waystone')).getByRole('alert')).toHaveTextContent(
      'The DFX server did not answer. Please try again in 30 seconds.',
    );
  });

  it('keeps the address and history of a network whose updates are delayed, and says so with Try again', async () => {
    const retry = jest.fn();
    mockWaystoneNetwork.mockReturnValue({ ...waystone(10000), delayed: { text: 'Late.', retryAfter: 30, retry } });
    await show({ networks: ['waystone'], rows: [ON_BOTH], onCopyAddress: jest.fn() });
    expect(notice('waystone')).toHaveAttribute('data-state', 'ready');
    expect(within(notice('waystone')).getByRole('status')).toHaveTextContent(
      /^Late\. Please try again in 30 seconds\.$/,
    );
    expect(screen.getByTestId('passkey-history-link')).toHaveAttribute('data-network', 'waystone');
    fireEvent.click(within(list()).getByRole('button', { expanded: false }));
    expect(screen.getByTitle(WAYSTONE_ADDRESS)).toBeInTheDocument();
    fireEvent.click(within(notice('waystone')).getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('merges both networks into one history and reads Mutinynet again on Try again', async () => {
    const read = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({
        address: 'tb1qown',
        balanceSats: 1,
        history: [{ txid: TXID, confirmed: false, time: null, netAmount: 1, direction: 'incoming' }],
      });
    await show({ rows: [ON_BOTH], mutinynet: read });
    expect(within(notice('mutinynet')).getByRole('alert')).toHaveTextContent(
      'Your Bitcoin Testnet address could not be loaded.',
    );
    await act(async () => fireEvent.click(within(notice('mutinynet')).getByRole('button', { name: 'Try again' })));
    expect(read).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('passkey-testnet-network-notice')).toBeNull();
    // The pending Mutinynet row first, then Waystone's.
    const links = screen.getAllByTestId('passkey-history-link');
    expect(links.map((item) => item.getAttribute('data-network'))).toEqual(['mutinynet', 'waystone']);
  });

  it('says nothing beside the list while a network loads', async () => {
    mockWaystoneNetwork.mockReturnValue({ status: 'loading' });
    await show({ rows: [ON_BOTH], mutinynet: jest.fn(() => new Promise<never>(() => undefined)) });
    expect(screen.queryByTestId('passkey-testnet-network-notice')).toBeNull();
    expect(screen.queryByTestId('passkey-testnet-incomplete')).toBeNull();
    expect(screen.queryByTestId('passkey-history-link')).toBeNull();
  });

  it.each([
    ['offline', { online: false }],
    ['while the wallet is locked (before a password unlocks it)', { open: LOCKED }],
  ])('reads nothing %s: every network says that it is not available', async (_case, props) => {
    const read = jest.fn();
    await show({ ...props, failed: true, mutinynet: read });
    expect(read).not.toHaveBeenCalled();
    expect(mockWaystoneNetwork).not.toHaveBeenCalled();
    expect(notice('mutinynet')).toHaveAttribute('data-state', 'unavailable');
    expect(notice('waystone')).toHaveTextContent('Waystone is not available for this wallet right now.');
    expect(screen.queryByTestId('passkey-history-link')).toBeNull();
    expect(screen.getByTestId('passkey-assets-error')).toBeInTheDocument();
  });

  it('says that Mutinynet is not available where the wallet has no reader for it', async () => {
    await show({ rows: [ON_BOTH], mutinynet: undefined });
    expect(notice('mutinynet')).toHaveAttribute('data-state', 'unavailable');
  });
});

describe('the test networks wallet-api offers', () => {
  it('never reads or names Mutinynet where only Waystone is offered', async () => {
    const read = mutinynet();
    await show({ networks: ['waystone'], rows: [testBitcoin(part('Waystone', '10000'))], mutinynet: read });
    expect(read).not.toHaveBeenCalled();
    expect(within(list()).getAllByTestId('passkey-asset-row')).toHaveLength(1);
    expect(screen.queryByText(/Mutinynet/)).toBeNull();
    const links = screen.getAllByTestId('passkey-history-link');
    expect(links.map((item) => item.getAttribute('data-network'))).toEqual(['waystone']);
  });

  it('never reads or names Waystone where only Mutinynet is offered', async () => {
    const read = mutinynet();
    await show({ networks: ['mutinynet'], rows: [testBitcoin(part('BitcoinMutinynet', '125000'))], mutinynet: read });
    expect(read).toHaveBeenCalledTimes(1);
    expect(mockWaystoneNetwork).not.toHaveBeenCalled();
    expect(screen.queryByText(/Waystone/)).toBeNull();
  });

  it('says that no network is available where wallet-api offers none, and reads nothing', async () => {
    const read = jest.fn();
    await show({ networks: [], mutinynet: read });
    expect(screen.getByTestId('passkey-no-network')).toHaveTextContent(
      'No network is available for this wallet right now.',
    );
    expect(screen.getAllByTestId('passkey-testnet-notice')).toHaveLength(1);
    expect(screen.queryByRole('region', { name: 'Your assets' })).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(mockWaystoneNetwork).not.toHaveBeenCalled();
  });
});

// The row of the report of 2026-12-21: what reached the address, in block 8600 (passkey-waystone.test.tsx checks that
// waystoneHistory names every row so).
it('shows a received Waystone payment as Bitcoin with Waystone as its network', async () => {
  mockWaystoneNetwork.mockReturnValue({
    ...waystone(5000),
    history: [{ ...waystoneRow, type: 'receive', direction: 'in', title: 'Received', date: 'Block 8600' }],
  });
  await show({ networks: ['waystone'] });
  const link = screen.getByTestId('passkey-history-link');
  expect(within(link).getByTestId('passkey-history-network')).toHaveTextContent('Bitcoin (Waystone) ·');
  expect(link).toHaveTextContent('Bitcoin (Waystone) · Block 8600');
  expect(link).not.toHaveTextContent(/(^|[^(])Waystone ·/);
});

describe('helpers', () => {
  it('links only a transaction hash on mutinynet.com', () => {
    expect(mutinynetExplorerLink(TXID)).toBe(`https://mutinynet.com/tx/${TXID}`);
    expect(mutinynetExplorerLink('nothex')).toBeUndefined();
    expect(mutinynetExplorerLink(undefined)).toBeUndefined();
  });

  it('lists no Mutinynet history where its account names none, or before it is read', () => {
    const t = (key: string) => key;
    expect(mutinynetHistory({ status: 'ready', account: { address: 'tb1qown', balanceSats: 0 } }, t, 'en')).toEqual([]);
    expect(mutinynetHistory(undefined, t, 'en')).toEqual([]);
  });

  it('puts the pending rows of every network first', () => {
    const a = { ...waystoneRow, txid: '1' };
    const b = { ...waystoneRow, txid: '2', pending: true };
    const c = { ...waystoneRow, txid: '3' };
    expect(testnetHistory([a], [b, c]).map((tx) => tx.txid)).toEqual(['2', '1', '3']);
  });
});
