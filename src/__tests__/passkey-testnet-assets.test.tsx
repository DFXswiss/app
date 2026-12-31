// Testnet of Expert mode on the wallet's one home page (passkey-testnet-assets.tsx): the same asset list and history
// components as Mainnet, one row per test network fed by its adapter, each row failing on its own, one common history
// with each network's explorer links, and the one generic warning of Testnet.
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

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { FeatureFlags } from '../config/feature-flags';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { resetModeState } from '../components/home/wallet/passkey-network-mode';
import { TESTNET_NOTICE, WAYSTONE_DRAFTS_NOTICE } from '../components/home/wallet/passkey-network-receive';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import PasskeyTestnetAssets, {
  mutinynetExplorerLink,
  mutinynetHistory,
  testnetHistory,
} from '../components/home/wallet/passkey-testnet-assets';
import type { PasskeyTx } from '../components/home/wallet/passkey-wallet-history';

const SESSION = { token: 'token-1', credentialId: 'c', bitcoinNetwork: 'mainnet', keys: {} } as unknown as OpenPasskey;
// A password account before its password unlocked the seed (or any wallet after a lock): no key ring.
const LOCKED = { token: 'token-1', bitcoinNetwork: 'mainnet', password: {} } as unknown as OpenPasskey;
const TXID = 'b'.repeat(64);
const WAYSTONE_TX = 'c'.repeat(64);
const WAYSTONE_ADDRESS = 'bcrt1zwaystoneaddressofthiswallet0000';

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

function rows(): HTMLElement[] {
  return within(screen.getByRole('region', { name: 'Your assets' })).getAllByTestId('passkey-asset-row');
}

function row(network: string): HTMLElement {
  const found = rows().find((item) => item.getAttribute('data-network') === network);
  if (!found) throw new Error(network);
  return found;
}

// Both test networks, as a wallet-api that offers them names them, unless a case names its own.
const BOTH = ['mutinynet', 'waystone'] as const;

beforeEach(() => {
  resetModeState();
  mockWaystoneNetwork.mockReset().mockReturnValue({
    status: 'ready',
    address: WAYSTONE_ADDRESS,
    confirmedSats: 10000,
    unconfirmedSats: 0,
    history: [waystoneRow],
  });
});

describe('PasskeyTestnetAssets', () => {
  it('lists exactly Mutinynet and Waystone as rows of the one asset list, with one Testnet warning', async () => {
    render(
      <PasskeyTestnetAssets
        networks={BOTH}
        open={SESSION}
        walletApi={{}}
        online
        mutinynet={jest.fn().mockResolvedValue(undefined)}
      />,
    );
    await act(async () => undefined);
    expect(rows().map((item) => item.getAttribute('data-network'))).toEqual(['mutinynet', 'waystone']);
    expect(screen.getAllByTestId('passkey-testnet-notice')).toHaveLength(1);
    expect(screen.getByTestId('passkey-testnet-notice')).toHaveTextContent(TESTNET_NOTICE);
    // No section, header or red label of a network of its own; nothing of Mainnet.
    expect(screen.queryByTestId('waystone')).toBeNull();
    expect(screen.queryByText('TEST NETWORK – no value')).toBeNull();
    expect(screen.queryByText(/CHF|EUR|USD/)).toBeNull();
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

  it('keeps the rows apart: Mutinynet not offered (404 EsploraNotConfigured) leaves Waystone usable', async () => {
    render(
      <PasskeyTestnetAssets
        networks={BOTH}
        open={SESSION}
        walletApi={{}}
        online
        mutinynet={jest.fn().mockResolvedValue(undefined)}
      />,
    );
    await act(async () => undefined);
    expect(row('mutinynet')).toHaveAttribute('data-state', 'unavailable');
    expect(row('mutinynet')).toHaveTextContent(
      'Bitcoin Testnet (Mutinynet) is not available for this wallet right now.',
    );
    expect(row('waystone')).toHaveAttribute('data-state', 'ready');
    expect(within(row('waystone')).getByTestId('passkey-asset-balance')).toHaveTextContent('10000 sats');
    // Waystone's rows in the common history, with its explorer.
    expect(screen.getByTestId('passkey-history-link')).toHaveAttribute(
      'href',
      `https://waystone.info/tx/${WAYSTONE_TX}`,
    );
  });

  it('keeps the rows apart the other way round: Waystone refused, Mutinynet shows its balance and history', async () => {
    const retry = jest.fn();
    mockWaystoneNetwork.mockReturnValue({ status: 'error', text: 'The DFX server did not answer.', retry });
    const read = jest.fn().mockResolvedValue({
      address: 'tb1qown',
      balanceSats: 125000,
      history: [{ txid: TXID, confirmed: true, time: 1_766_000_000, netAmount: 125000, direction: 'incoming' }],
    });
    render(<PasskeyTestnetAssets networks={BOTH} open={SESSION} walletApi={{}} online mutinynet={read} />);
    await act(async () => undefined);
    expect(row('mutinynet')).toHaveAttribute('data-state', 'ready');
    expect(within(row('mutinynet')).getByTestId('passkey-asset-balance')).toHaveTextContent('0.00125 BTC');
    expect(row('waystone')).toHaveAttribute('data-state', 'error');
    expect(within(row('waystone')).getByRole('alert')).toHaveTextContent('The DFX server did not answer.');
    fireEvent.click(within(row('waystone')).getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
    const link = screen.getByTestId('passkey-history-link');
    expect(link).toHaveAttribute('href', `https://mutinynet.com/tx/${TXID}`);
    expect(link).toHaveAttribute('data-network', 'mutinynet');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveTextContent('Bitcoin Testnet (Mutinynet)');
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
    render(<PasskeyTestnetAssets networks={BOTH} open={SESSION} walletApi={{}} online mutinynet={read} />);
    await act(async () => undefined);
    expect(row('mutinynet')).toHaveAttribute('data-state', 'error');
    await act(async () => fireEvent.click(within(row('mutinynet')).getByRole('button', { name: 'Try again' })));
    expect(read).toHaveBeenCalledTimes(2);
    const links = screen.getAllByTestId('passkey-history-link');
    // The pending Mutinynet row first, then Waystone's.
    expect(links.map((item) => item.getAttribute('data-network'))).toEqual(['mutinynet', 'waystone']);
  });

  it('reads nothing offline and while locked: every row unavailable', () => {
    const read = jest.fn();
    const view = render(
      <PasskeyTestnetAssets networks={BOTH} open={SESSION} walletApi={{}} online={false} mutinynet={read} />,
    );
    expect(read).not.toHaveBeenCalled();
    expect(mockWaystoneNetwork).not.toHaveBeenCalled();
    expect(rows().map((item) => item.getAttribute('data-state'))).toEqual(['unavailable', 'unavailable']);
    view.unmount();
    render(<PasskeyTestnetAssets networks={BOTH} open={SESSION} walletApi={{}} online />);
    expect(row('mutinynet')).toHaveAttribute('data-state', 'unavailable');
    expect(row('waystone')).toHaveAttribute('data-state', 'ready');
  });

  it('reads and shows no Testnet data while the wallet is locked (before a password unlocks it)', () => {
    const read = jest.fn();
    render(<PasskeyTestnetAssets networks={BOTH} open={LOCKED} walletApi={{}} online mutinynet={read} />);
    expect(read).not.toHaveBeenCalled();
    expect(mockWaystoneNetwork).not.toHaveBeenCalled();
    expect(rows().map((item) => item.getAttribute('data-state'))).toEqual(['unavailable', 'unavailable']);
    expect(screen.queryByTestId('passkey-history-link')).toBeNull();
  });

  it('shows Waystone loading and stopped in the generic states', () => {
    mockWaystoneNetwork.mockReturnValue({ status: 'loading' });
    const view = render(<PasskeyTestnetAssets networks={BOTH} open={SESSION} walletApi={{}} online />);
    expect(row('waystone')).toHaveAttribute('data-state', 'loading');
    view.unmount();
    mockWaystoneNetwork.mockReturnValue({ status: 'unavailable', text: 'Waystone stopped.' });
    render(<PasskeyTestnetAssets networks={BOTH} open={SESSION} walletApi={{}} online />);
    expect(row('waystone')).toHaveTextContent('Waystone is not available for this wallet right now.');
  });
});

describe('PasskeyTestnetAssets with the test networks wallet-api offers', () => {
  // DEV: Waystone alone on Testnet.
  const DEV = ['waystone'] as const;

  it('lists Waystone as the one row with its balance and history, and never reads Mutinynet', async () => {
    const read = jest.fn().mockResolvedValue({
      address: 'tb1qown',
      balanceSats: 125000,
      history: [{ txid: TXID, confirmed: true, time: 1_766_000_000, netAmount: 125000, direction: 'incoming' }],
    });
    const onCopy = jest.fn();
    render(
      <PasskeyTestnetAssets
        networks={DEV}
        open={SESSION}
        walletApi={{}}
        online
        mutinynet={read}
        onCopyAddress={onCopy}
      />,
    );
    await act(async () => undefined);
    expect(read).not.toHaveBeenCalled();
    expect(rows().map((item) => item.getAttribute('data-network'))).toEqual(['waystone']);
    expect(within(row('waystone')).getByTestId('passkey-asset-balance')).toHaveTextContent('10000 sats');
    expect(screen.getAllByTestId('passkey-testnet-notice')).toHaveLength(1);
    expect(screen.queryByText(/Mutinynet/)).toBeNull();
    // The common history holds Waystone's rows only.
    const links = screen.getAllByTestId('passkey-history-link');
    expect(links.map((item) => item.getAttribute('data-network'))).toEqual(['waystone']);
    // The row's address and Copy, as on every row.
    fireEvent.click(within(row('waystone')).getByRole('button', { expanded: false }));
    fireEvent.click(within(row('waystone')).getByRole('button', { name: /^Copy address/ }));
    expect(onCopy).toHaveBeenLastCalledWith(WAYSTONE_ADDRESS);
  });

  it('shows the one Waystone row unavailable offline and while locked, reading nothing', () => {
    const read = jest.fn();
    const view = render(
      <PasskeyTestnetAssets networks={DEV} open={SESSION} walletApi={{}} online={false} mutinynet={read} />,
    );
    expect(rows().map((item) => item.getAttribute('data-network'))).toEqual(['waystone']);
    expect(row('waystone')).toHaveAttribute('data-state', 'unavailable');
    view.unmount();
    render(<PasskeyTestnetAssets networks={DEV} open={LOCKED} walletApi={{}} online mutinynet={read} />);
    expect(rows().map((item) => item.getAttribute('data-state'))).toEqual(['unavailable']);
    expect(read).not.toHaveBeenCalled();
    expect(mockWaystoneNetwork).not.toHaveBeenCalled();
  });

  it('lists Mutinynet alone where wallet-api offers only it, and never reads Waystone', async () => {
    const read = jest.fn().mockResolvedValue({ address: 'tb1qown', balanceSats: 1, history: [] });
    render(<PasskeyTestnetAssets networks={['mutinynet']} open={SESSION} walletApi={{}} online mutinynet={read} />);
    await act(async () => undefined);
    expect(read).toHaveBeenCalledTimes(1);
    expect(mockWaystoneNetwork).not.toHaveBeenCalled();
    expect(rows().map((item) => item.getAttribute('data-network'))).toEqual(['mutinynet']);
    expect(screen.queryByText(/Waystone/)).toBeNull();
  });

  it('says that no network is available where wallet-api offers none, and reads nothing', () => {
    const read = jest.fn();
    render(<PasskeyTestnetAssets networks={[]} open={SESSION} walletApi={{}} online mutinynet={read} />);
    expect(screen.getByTestId('passkey-no-network')).toHaveTextContent(
      'No network is available for this wallet right now.',
    );
    expect(screen.getAllByTestId('passkey-testnet-notice')).toHaveLength(1);
    expect(screen.queryByRole('region', { name: 'Your assets' })).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(mockWaystoneNetwork).not.toHaveBeenCalled();
  });
});

describe('the same row as Mainnet', () => {
  it("expands a ready row to the wallet's address on that network with Copy, and only a ready one", async () => {
    const onCopy = jest.fn();
    const read = jest.fn().mockResolvedValue({ address: 'tb1qmutinynetownaddress00', balanceSats: 1, history: [] });
    render(
      <PasskeyTestnetAssets
        networks={BOTH}
        open={SESSION}
        walletApi={{}}
        online
        mutinynet={read}
        onCopyAddress={onCopy}
      />,
    );
    await act(async () => undefined);
    for (const [network, address] of [
      ['waystone', WAYSTONE_ADDRESS],
      ['mutinynet', 'tb1qmutinynetownaddress00'],
    ]) {
      const header = within(row(network)).getByRole('button', { expanded: false });
      fireEvent.click(header);
      expect(header).toHaveAttribute('aria-expanded', 'true');
      const panel = within(row(network)).getByTestId('passkey-asset-address');
      expect(within(panel).getByTitle(address)).toBeInTheDocument();
      fireEvent.click(within(panel).getByRole('button', { name: /^Copy address/ }));
      expect(onCopy).toHaveBeenLastCalledWith(address);
    }
  });

  it('offers no expansion where the network has no address of the wallet (unavailable, error, loading)', async () => {
    mockWaystoneNetwork.mockReturnValue({ status: 'loading' });
    render(
      <PasskeyTestnetAssets
        networks={BOTH}
        open={SESSION}
        walletApi={{}}
        online
        mutinynet={jest.fn().mockResolvedValue(undefined)}
        onCopyAddress={jest.fn()}
      />,
    );
    await act(async () => undefined);
    expect(within(row('waystone')).queryByRole('button')).toBeNull();
    expect(within(row('mutinynet')).queryByRole('button')).toBeNull();
  });

  it("names wallet-api's wait in Waystone's error row, and what is not confirmed yet in its ready row", async () => {
    const props = { open: SESSION, walletApi: {}, online: true, mutinynet: jest.fn().mockResolvedValue(undefined) };
    mockWaystoneNetwork.mockReturnValue({
      status: 'error',
      text: 'The DFX server did not answer.',
      retryAfter: 30,
      retry: jest.fn(),
    });
    const { unmount } = render(<PasskeyTestnetAssets networks={BOTH} {...props} onCopyAddress={jest.fn()} />);
    await act(async () => undefined);
    expect(row('waystone')).toHaveAttribute('data-state', 'error');
    expect(within(row('waystone')).getByRole('alert')).toHaveTextContent(
      'The DFX server did not answer. Please try again in 30 seconds.',
    );
    unmount();
    mockWaystoneNetwork.mockReturnValue({
      status: 'ready',
      address: WAYSTONE_ADDRESS,
      confirmedSats: 13_000,
      unconfirmedSats: 500,
      history: [],
    });
    render(<PasskeyTestnetAssets networks={BOTH} {...props} onCopyAddress={jest.fn()} />);
    await act(async () => undefined);
    expect(row('waystone')).toHaveAttribute('data-state', 'ready');
    expect(within(row('waystone')).getByTestId('passkey-asset-balance')).toHaveTextContent('13000 sats');
    expect(within(row('waystone')).getByTestId('passkey-asset-value')).toHaveTextContent(
      'plus 500 sats not confirmed yet',
    );
  });

  // The asset held on Waystone is Bitcoin: the row names Bitcoin with the Bitcoin icon, and Waystone only as its network,
  // the caption that tells it apart from Bitcoin on Bitcoin Testnet (Mutinynet).
  it.each([true, false])(
    'names the asset of Waystone Bitcoin, with Waystone as its network only (icons %s)',
    async (icons) => {
      const configured = FeatureFlags.walletAssetIcons;
      FeatureFlags.walletAssetIcons = icons;
      try {
        render(
          <PasskeyTestnetAssets
            networks={BOTH}
            open={SESSION}
            walletApi={{}}
            online
            mutinynet={jest.fn().mockResolvedValue({ address: 'tb1qown', balanceSats: 1, history: [] })}
            onCopyAddress={jest.fn()}
          />,
        );
        await act(async () => undefined);
        for (const [network, caption] of [
          ['waystone', 'Waystone'],
          ['mutinynet', 'Bitcoin Testnet (Mutinynet)'],
        ]) {
          const name = within(row(network)).getByTestId('passkey-asset-name');
          expect(name.querySelector('b')).toHaveTextContent(/^Bitcoin$/);
          expect(name).toHaveTextContent(new RegExp(`^Bitcoin${caption.replace(/[()]/g, '\\$&')}$`));
        }
        const waystone = row('waystone');
        if (icons) {
          expect(within(waystone).getByTestId('passkey-asset-icon')).toHaveAttribute('data-icon', 'BTC');
          expect(within(waystone).queryByTestId('passkey-asset-icon-placeholder')).toBeNull();
        } else {
          expect(within(waystone).queryByTestId('passkey-asset-icon')).toBeNull();
        }
        // The expanded row names the network of its address: that is Waystone's own line.
        fireEvent.click(within(waystone).getByRole('button', { expanded: false }));
        expect(within(waystone).getByTestId('passkey-asset-address')).toHaveTextContent(/^Waystone/);
        expect(screen.queryByText('Official public test network of waystone.info')).toBeNull();
      } finally {
        FeatureFlags.walletAssetIcons = configured;
      }
    },
  );

  // The row of the report of 2026-12-21: what reached the address, in block 8600 (passkey-waystone.test.tsx checks that
  // waystoneHistory names every row so).
  it('shows a received Waystone row as Bitcoin with Waystone as its network', async () => {
    mockWaystoneNetwork.mockReturnValue({
      status: 'ready',
      address: WAYSTONE_ADDRESS,
      confirmedSats: 5000,
      unconfirmedSats: 0,
      history: [{ ...waystoneRow, type: 'receive', direction: 'in', title: 'Received', date: 'Block 8600' }],
    });
    render(<PasskeyTestnetAssets networks={['waystone']} open={SESSION} walletApi={{}} online />);
    await act(async () => undefined);
    const link = screen.getByTestId('passkey-history-link');
    expect(within(link).getByTestId('passkey-history-network')).toHaveTextContent('Bitcoin (Waystone) ·');
    expect(link).toHaveTextContent('Bitcoin (Waystone) · Block 8600');
    expect(link).not.toHaveTextContent(/(^|[^(])Waystone ·/);
  });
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
