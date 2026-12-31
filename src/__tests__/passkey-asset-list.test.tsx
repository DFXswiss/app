import type { WalletPortfolioAsset } from '@dfx.swiss/react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import PasskeyAssetList, {
  knownAssetIcon,
  belowColumns,
  repeatsTitle,
  rowColumns,
} from '../components/home/wallet/passkey-asset-list';
import type { HoldingNetwork, HoldingRow, ShownHolding } from '../components/home/wallet/passkey-portfolio';
import { formatMoney } from '../components/home/wallet/passkey-price';
import { FeatureFlags } from '../config/feature-flags';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string) => text,
  }),
}));

// The balance of an asset on one network, in the unit it has there.
function network(
  id: string,
  family: string,
  patch: Partial<WalletPortfolioAsset> = {},
  unit: HoldingNetwork['unit'] = { symbol: 'BTC', decimals: 8 },
): HoldingNetwork {
  const part: WalletPortfolioAsset = {
    assetId: `${id}:${unit?.symbol}`,
    source: 'chain',
    balance: '150000',
    value: 1200.5,
    state: 'synced',
    testValue: false,
    ...patch,
  };
  return { id, name: `${id} network`, family, unit, part };
}

function shown(patch: Partial<ShownHolding> = {}): ShownHolding {
  return {
    asset: 'BTC',
    symbol: 'BTC',
    name: 'Bitcoin',
    decimals: 8,
    balance: '150000',
    value: 1200.5,
    state: 'synced',
    ...patch,
  };
}

const ETH_UNIT = { symbol: 'ETH', decimals: 18 };

const rows: HoldingRow[] = [
  { holding: shown(), networks: [network('Bitcoin', 'bitcoin')] },
  {
    holding: shown({
      asset: 'ETH',
      ...ETH_UNIT,
      name: 'Ether',
      balance: null,
      value: null,
      state: 'syncing',
    }),
    networks: [network('Ethereum', 'evm', { balance: null, value: null, state: 'syncing' }, ETH_UNIT)],
  },
];

// BTC on Bitcoin and on Spark: 150 000 and 21 000 sats, summed by wallet-api.
const btcOnBoth: HoldingRow = {
  holding: shown({ balance: '171000', value: 1368.57 }),
  networks: [
    network('Bitcoin', 'bitcoin'),
    network('Spark', 'spark', { source: 'spark', balance: '21000', value: 168.07 }),
  ],
};
const etherRow: HoldingRow = {
  holding: shown({ asset: 'ETH', ...ETH_UNIT, name: 'Ether', balance: '0', value: 0 }),
  networks: [network('Ethereum', 'evm', { balance: '0', value: 0 }, ETH_UNIT)],
};
const euroRow: HoldingRow = {
  holding: shown({ asset: 'fiat:EUR', symbol: 'EUR', name: 'Euro', decimals: 2, balance: '1250', value: 12.5 }),
};

function list(): HTMLElement {
  return screen.getByRole('region', { name: 'Your assets' });
}

function renderGlass(element: JSX.Element) {
  return render(
    <GlassDesignContext.Provider value={{ current: new Set<string>() }}>{element}</GlassDesignContext.Provider>,
  );
}

// The cases set the switch walletAssetIcons themselves: off for the rendering without icons, on in the block that
// tests the icons.
const configuredIcons = FeatureFlags.walletAssetIcons;
beforeEach(() => {
  FeatureFlags.walletAssetIcons = false;
});
afterAll(() => {
  FeatureFlags.walletAssetIcons = configuredIcons;
});

describe('PasskeyAssetList', () => {
  it('shows each asset with its balance and value, and names no network', () => {
    render(<PasskeyAssetList rows={rows} currency="EUR" />);
    const items = within(list()).getAllByTestId('passkey-asset-row');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAttribute('data-state', 'synced');
    expect(items[0]).toHaveAttribute('data-asset', 'BTC');
    expect(within(items[0]).getByTestId('passkey-asset-name')).toHaveTextContent(/^Bitcoin$/);
    expect(items[0]).toHaveTextContent('0.0015 BTC');
    expect(items[0]).toHaveTextContent('€ 1,200.50');
    expect(list()).not.toHaveTextContent('network');
  });

  it('shows BTC on Bitcoin and on Spark as one row with the balance and value wallet-api summed', () => {
    render(<PasskeyAssetList rows={[btcOnBoth]} currency="EUR" />);
    const row = within(list()).getByTestId('passkey-asset-row');
    expect(row).toHaveTextContent(`Bitcoin0.00171 BTC${formatMoney(1368.57, 'EUR', 'en-US')}`);
    expect(screen.queryByTestId('passkey-asset-network')).not.toBeInTheDocument();
  });

  it('says syncing instead of a zero for an asset that syncs', () => {
    render(<PasskeyAssetList rows={rows} currency="CHF" />);
    const syncing = within(list()).getAllByTestId('passkey-asset-row')[1];
    expect(syncing).toHaveAttribute('data-state', 'syncing');
    expect(syncing).toHaveTextContent('Ether');
    expect(syncing).toHaveTextContent('Syncing…');
    expect(syncing).not.toHaveTextContent('0');
    expect(within(syncing).queryByText(/CHF/)).not.toBeInTheDocument();
  });

  it('shows no amount as complete while an asset syncs, even if the answer names one', () => {
    render(<PasskeyAssetList rows={[{ holding: shown({ state: 'syncing' }) }]} currency="CHF" />);
    expect(within(list()).getByTestId('passkey-asset-value')).toHaveTextContent(/^Syncing…$/);
  });

  it('shows the balance of an asset whose value is not known, without a value', () => {
    render(<PasskeyAssetList rows={[{ holding: shown({ value: null }) }]} currency="CHF" />);
    expect(within(list()).getByTestId('passkey-asset-value')).toHaveTextContent(/^0\.0015 BTC$/);
  });

  it('shows the EUR and CHF balances as money, with their value only in another display currency', () => {
    const francRow: HoldingRow = {
      holding: shown({
        asset: 'fiat:CHF',
        symbol: 'CHF',
        name: 'Swiss Franc',
        decimals: 2,
        balance: '2000',
        value: 21.3,
        state: 'stale',
      }),
    };
    render(<PasskeyAssetList rows={[rows[0], euroRow, francRow]} currency="EUR" />);
    const [, euro, franc] = within(list()).getAllByTestId('passkey-asset-row');
    expect(euro).toHaveAttribute('data-asset', 'fiat:EUR');
    expect(euro).toHaveTextContent('Euro');
    expect(euro).toHaveTextContent('Cash balance');
    // Shown in euros already: one amount, no second line with the same value.
    expect(within(euro).getAllByText(formatMoney(12.5, 'EUR', 'en-US'))).toHaveLength(1);
    expect(franc).toHaveAttribute('data-state', 'stale');
    expect(franc).toHaveTextContent('Swiss franc');
    expect(franc).toHaveTextContent(formatMoney(20, 'CHF', 'en-US'));
    expect(franc).toHaveTextContent(formatMoney(21.3, 'EUR', 'en-US'));
  });

  it('says syncing instead of a zero for a fiat balance that syncs', () => {
    const syncing = { ...euroRow.holding, balance: null, value: null, state: 'syncing' as const };
    render(<PasskeyAssetList rows={[{ holding: syncing }]} currency="CHF" />);
    const row = within(list()).getByTestId('passkey-asset-row');
    expect(row).toHaveTextContent('Syncing…');
    expect(row).not.toHaveTextContent('0');
  });

  it('says there are no assets yet', () => {
    render(<PasskeyAssetList rows={[]} currency="CHF" />);
    expect(list()).toHaveTextContent('No assets yet');
    expect(screen.queryByTestId('passkey-asset-row')).not.toBeInTheDocument();
  });

  it('says the assets are not available after a failure', () => {
    render(<PasskeyAssetList failed currency="CHF" />);
    expect(screen.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
  });

  describe('the networks of an asset, in its details', () => {
    function lines(row: HoldingRow): HTMLElement[] {
      render(<PasskeyAssetList rows={[row]} currency="EUR" />);
      const item = within(list()).getByTestId('passkey-asset-row');
      expect(within(item).queryByTestId('passkey-asset-details')).not.toBeInTheDocument();
      fireEvent.click(within(item).getByRole('button'));
      return within(within(item).getByTestId('passkey-asset-details')).getAllByTestId('passkey-asset-network');
    }

    it('shows the balance and value on each network once the row is expanded', () => {
      const [bitcoin, spark] = lines(btcOnBoth);
      expect(bitcoin).toHaveAttribute('data-network', 'Bitcoin');
      expect(bitcoin).toHaveTextContent(`Bitcoin network0.0015 BTC${formatMoney(1200.5, 'EUR', 'en-US')}`);
      expect(spark).toHaveAttribute('data-network', 'Spark');
      expect(spark).toHaveTextContent(`Spark network0.00021 BTC${formatMoney(168.07, 'EUR', 'en-US')}`);
    });

    it('names the network that syncs and the balance the other one has', () => {
      const [bitcoin, spark] = lines({
        holding: shown({ balance: null, value: null, state: 'syncing' }),
        networks: [
          network('Bitcoin', 'bitcoin'),
          network('Spark', 'spark', { balance: null, value: null, state: 'syncing' }),
        ],
      });
      expect(bitcoin).toHaveTextContent('0.0015 BTC');
      expect(spark).toHaveAttribute('data-state', 'syncing');
      expect(spark).toHaveTextContent(/^Spark networkSyncing…$/);
    });

    it('shows a network without a balance as zero, and each network in its own decimals', () => {
      const [first, second, empty] = lines({
        holding: shown({ asset: 'USDT', symbol: 'USDT', name: 'Tether', decimals: 18, balance: '3000000000000000000' }),
        networks: [
          network('Ethereum', 'evm', { balance: '1000000', value: null }, { symbol: 'USDT', decimals: 6 }),
          network('Other', 'evm', { balance: '2000000000000000000' }, { symbol: 'USDT', decimals: 18 }),
          network('Third', 'evm', { balance: '0', value: 0 }, { symbol: 'USDT', decimals: 6 }),
        ],
      });
      expect(screen.getByTestId('passkey-asset-value')).toHaveTextContent('3 USDT');
      expect(first).toHaveTextContent(/^Ethereum network1 USDT$/);
      expect(second).toHaveTextContent('2 USDT');
      expect(empty).toHaveTextContent(`0 USDT${formatMoney(0, 'EUR', 'en-US')}`);
    });

    it('shows no amount on a network whose unit the registry does not name', () => {
      const [line] = lines({ holding: shown(), networks: [{ ...network('Other', 'evm'), unit: undefined }] });
      expect(line).toHaveTextContent(/^Other networkNot available yet$/);
    });

    it('does not expand a row without networks (a fiat balance, the offline view)', () => {
      render(<PasskeyAssetList rows={[{ holding: shown() }, euroRow]} currency="EUR" />);
      expect(within(list()).queryByRole('button')).not.toBeInTheDocument();
    });
  });

  describe('with the addresses of the open wallet', () => {
    function addresses(families: string[]) {
      return {
        offers: jest.fn((_network: string, family: string) => families.includes(family)),
        read: jest.fn((family: string) =>
          family === 'bitcoin'
            ? { label: 'Bitcoin Mainnet', address: 'bc1qexampleaddress0000000000000000000wallet' }
            : { label: 'Ethereum & EVM', error: 'The address could not be derived.' },
        ),
        note: jest.fn((family: string) => (family === 'bitcoin' ? <p data-testid="note">All used</p> : null)),
        onCopy: jest.fn(),
      };
    }

    it('keeps every row collapsed at first and derives no address before a row is expanded', () => {
      const offered = addresses(['bitcoin', 'evm']);
      render(<PasskeyAssetList rows={[btcOnBoth, etherRow, euroRow]} currency="EUR" addresses={offered} />);
      const [bitcoin, ether, euro] = within(list()).getAllByTestId('passkey-asset-row');
      expect(within(bitcoin).getByRole('button', { name: /^Bitcoin/ })).toHaveAttribute('aria-expanded', 'false');
      expect(within(ether).getByRole('button', { name: /^Ether/ })).toHaveAttribute('aria-expanded', 'false');
      expect(within(euro).queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-asset-address')).not.toBeInTheDocument();
      expect(offered.read).not.toHaveBeenCalled();
      expect(offered.offers).toHaveBeenCalledWith('Bitcoin', 'bitcoin');
      expect(offered.offers).toHaveBeenCalledWith('Spark', 'spark');
      expect(offered.offers).toHaveBeenCalledWith('Ethereum', 'evm');
    });

    it('shows the address of the asset with a copy button and its note once the row is expanded', () => {
      const offered = addresses(['bitcoin', 'evm']);
      render(<PasskeyAssetList rows={[btcOnBoth]} currency="EUR" addresses={offered} />);
      const row = within(list()).getByTestId('passkey-asset-row');
      const toggle = within(row).getByRole('button', { name: /^Bitcoin/ });
      fireEvent.click(toggle);

      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(toggle).toHaveAttribute('aria-controls', within(row).getByTestId('passkey-asset-details').id);
      // The Spark network has no address of this device: one address, that of Bitcoin.
      const panel = within(row).getByTestId('passkey-asset-address');
      expect(offered.read.mock.calls).toEqual([['bitcoin']]);
      expect(panel).toHaveTextContent('Bitcoin Mainnet');
      expect(within(panel).getByTitle('bc1qexampleaddress0000000000000000000wallet')).toHaveTextContent(
        'bc1qexampl…00wallet',
      );
      expect(within(panel).getByTestId('note')).toHaveTextContent('All used');
      fireEvent.click(within(panel).getByRole('button', { name: 'Copy address Bitcoin Mainnet' }));
      expect(offered.onCopy).toHaveBeenCalledWith('bc1qexampleaddress0000000000000000000wallet');

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle).not.toHaveAttribute('aria-controls');
      expect(within(row).queryByTestId('passkey-asset-details')).not.toBeInTheDocument();
    });

    it('shows one address per family: networks of one family share it, another family has its own', () => {
      const token: HoldingRow = {
        holding: shown({ asset: 'XYZ', symbol: 'XYZ', name: 'Token' }),
        networks: [network('Ethereum', 'evm'), network('Other', 'evm'), network('Bitcoin', 'bitcoin')],
      };
      const offered = addresses(['bitcoin', 'evm']);
      offered.read.mockImplementation((family: string) => ({
        label: `Label ${family}`,
        address: `${family}0000000000`,
      }));
      const view = render(<PasskeyAssetList rows={[token]} currency="EUR" addresses={offered} />);
      fireEvent.click(within(list()).getByRole('button', { name: /^Token/ }));
      expect(screen.getAllByTestId('passkey-asset-address')).toHaveLength(2);
      view.unmount();

      // In glass the title says Address for the one address of an asset; of two, each one names its family.
      renderGlass(<PasskeyAssetList rows={[token]} currency="EUR" addresses={offered} />);
      fireEvent.click(within(list()).getByRole('button', { name: /^Token/ }));
      const [evm, bitcoin] = screen.getAllByTestId('passkey-asset-address');
      expect(within(evm).getByText('Label evm')).toBeInTheDocument();
      expect(within(bitcoin).getByText('Label bitcoin')).toBeInTheDocument();
      fireEvent.click(within(bitcoin).getByRole('button', { name: 'Copy address Label bitcoin' }));
      expect(offered.onCopy).toHaveBeenCalledWith('bitcoin0000000000');
    });

    it('says why an address cannot be shown, without a copy button, and expands each row on its own', () => {
      const offered = { ...addresses(['bitcoin', 'evm']), note: undefined };
      render(<PasskeyAssetList rows={[rows[0], etherRow]} currency="EUR" addresses={offered} />);
      const [bitcoin, ether] = within(list()).getAllByTestId('passkey-asset-row');
      fireEvent.click(within(ether).getByRole('button', { name: /^Ether/ }));

      const panel = within(ether).getByTestId('passkey-asset-address');
      expect(panel).toHaveTextContent('Ethereum & EVM');
      expect(panel).toHaveTextContent('The address could not be derived.');
      expect(within(panel).queryByRole('button')).not.toBeInTheDocument();
      expect(within(bitcoin).getByRole('button', { name: /^Bitcoin/ })).toHaveAttribute('aria-expanded', 'false');
      expect(within(bitcoin).queryByTestId('passkey-asset-address')).not.toBeInTheDocument();
    });

    describe('chain icon of an on-chain address', () => {
      const original = FeatureFlags.walletOnchainIcon;
      afterEach(() => {
        FeatureFlags.walletOnchainIcon = original;
      });
      const sparkRow: HoldingRow = { holding: shown({ asset: 'other' }), networks: [network('Spark', 'spark')] };
      const withAddresses = {
        offers: () => true,
        read: (family: string) =>
          family === 'evm'
            ? { label: 'Ethereum & EVM', error: 'The address could not be derived.' }
            : {
                label: family === 'spark' ? 'Lightning (Spark)' : 'Bitcoin Mainnet',
                address: `${family}address0000000000`,
              },
        onCopy: jest.fn(),
      };

      function expand(index: number): HTMLElement {
        const row = within(list()).getAllByTestId('passkey-asset-row')[index];
        fireEvent.click(within(row).getByRole('button'));
        return within(row).getByTestId('passkey-asset-address');
      }

      it('marks the address of an on-chain family beside its network while walletOnchainIcon is on', () => {
        FeatureFlags.walletOnchainIcon = true;
        render(<PasskeyAssetList rows={[rows[0], etherRow, sparkRow]} currency="EUR" addresses={withAddresses} />);
        const bitcoin = expand(0);
        const icon = within(bitcoin).getByRole('img', { name: 'On-chain' });
        expect(icon).toHaveAttribute('title', 'On-chain');
        expect(icon.previousElementSibling).toHaveTextContent('Bitcoin Mainnet');
        // An address that cannot be shown gets no mark, nor does the Spark address, which is not on-chain.
        expect(within(expand(1)).queryByRole('img', { name: 'On-chain' })).toBeNull();
        const spark = expand(2);
        expect(spark).toHaveTextContent('Lightning (Spark)');
        expect(within(spark).queryByRole('img', { name: 'On-chain' })).toBeNull();
      });

      it('marks no address while walletOnchainIcon is off', () => {
        FeatureFlags.walletOnchainIcon = false;
        render(<PasskeyAssetList rows={[rows[0]]} currency="EUR" addresses={withAddresses} />);
        expect(expand(0)).toHaveTextContent('Bitcoin Mainnet');
        expect(screen.queryByRole('img', { name: 'On-chain' })).toBeNull();
      });
    });

    it('shows no address of a family the wallet does not offer, only the networks', () => {
      render(<PasskeyAssetList rows={[etherRow]} currency="EUR" addresses={addresses(['bitcoin'])} />);
      fireEvent.click(within(list()).getByRole('button', { name: /^Ether/ }));
      expect(screen.getByTestId('passkey-asset-network')).toHaveTextContent('Ethereum network');
      expect(screen.queryByTestId('passkey-asset-address')).not.toBeInTheDocument();
    });
  });

  describe('icons (switch walletAssetIcons)', () => {
    const unknownRow: HoldingRow = {
      holding: shown({ asset: 'XYZ', symbol: 'XYZ', name: 'Unknown token' }),
      networks: [network('Bitcoin', 'bitcoin')],
    };

    function addresses(label: string) {
      return {
        offers: jest.fn(() => true),
        read: jest.fn(() => ({ label, address: 'bc1qexampleaddress0000000000000000000wallet' })),
        onCopy: jest.fn(),
      };
    }

    beforeEach(() => {
      FeatureFlags.walletAssetIcons = true;
    });

    it('shows the icon of each asset left of its name, and a subtitle only for a fiat balance', () => {
      render(<PasskeyAssetList rows={[rows[0], rows[1], euroRow]} currency="EUR" />);
      const [bitcoin, ether, euro] = within(list()).getAllByTestId('passkey-asset-row');

      const icon = within(bitcoin).getByTestId('passkey-asset-icon');
      expect(icon).toHaveAttribute('data-icon', 'BTC');
      // Decorative next to the visible name: no second announcement of it.
      expect(icon).toHaveAttribute('aria-hidden', 'true');
      expect(icon.querySelector('svg')).toBeInTheDocument();
      expect(icon.nextElementSibling).toHaveTextContent(/^Bitcoin$/);
      expect(bitcoin).toHaveTextContent('0.0015 BTC');
      expect(within(ether).getByTestId('passkey-asset-icon')).toHaveAttribute('data-icon', 'ETH');
      expect(within(ether).getByTestId('passkey-asset-name')).toHaveTextContent(/^Ether$/);

      // A fiat balance shows the icon of its currency and keeps its subtitle.
      expect(within(euro).getByTestId('passkey-asset-icon')).toHaveAttribute('data-icon', 'EUR');
      expect(euro).toHaveTextContent('Cash balance');
    });

    it('shows a neutral placeholder for an asset without an icon', () => {
      render(<PasskeyAssetList rows={[unknownRow]} currency="EUR" />);
      const row = within(list()).getByTestId('passkey-asset-row');
      expect(within(row).queryByTestId('passkey-asset-icon')).not.toBeInTheDocument();
      expect(within(row).getByTestId('passkey-asset-icon-placeholder')).toHaveAttribute('aria-hidden', 'true');
      expect(row).toHaveTextContent('Unknown token');
    });

    it('shows the icon instead of the label over the address, with the label as its accessible name', () => {
      const offered = addresses('Bitcoin');
      render(<PasskeyAssetList rows={[rows[0]]} currency="EUR" addresses={offered} />);
      const row = within(list()).getByTestId('passkey-asset-row');
      const toggle = within(row).getByRole('button', { name: /^Bitcoin/ });
      fireEvent.click(toggle);

      const panel = within(row).getByTestId('passkey-asset-address');
      const icon = within(panel).getByRole('img', { name: 'Bitcoin' });
      expect(icon).toHaveAttribute('data-icon', 'BTC');
      expect(icon).not.toHaveAttribute('aria-hidden');
      expect(panel).not.toHaveTextContent('Bitcoin');
      expect(within(panel).getByTitle('bc1qexampleaddress0000000000000000000wallet')).toHaveTextContent(
        'bc1qexampl…00wallet',
      );
      fireEvent.click(within(panel).getByRole('button', { name: 'Copy address Bitcoin' }));
      expect(offered.onCopy).toHaveBeenCalledWith('bc1qexampleaddress0000000000000000000wallet');
    });

    it('keeps the label over the address of an asset without an icon', () => {
      render(<PasskeyAssetList rows={[unknownRow]} currency="EUR" addresses={addresses('Bitcoin')} />);
      const row = within(list()).getByTestId('passkey-asset-row');
      fireEvent.click(within(row).getByRole('button', { name: /^Unknown token/ }));
      const panel = within(row).getByTestId('passkey-asset-address');
      // No asset icon; the on-chain chain icon (switch walletOnchainIcon) is no asset icon.
      expect(within(panel).queryByRole('img', { name: (name) => name !== 'On-chain' })).not.toBeInTheDocument();
      expect(panel).toHaveTextContent('Bitcoin');
      expect(within(panel).getByRole('button', { name: 'Copy address Bitcoin' })).toBeInTheDocument();
    });

    it('keeps the label of the EVM address in the rows of EVM tokens and of Ether, without an icon', () => {
      const tetherRow: HoldingRow = {
        holding: shown({ asset: 'USDT', symbol: 'USDT', name: 'Tether', decimals: 6, balance: '1', value: 0 }),
        networks: [network('Ethereum', 'evm', {}, { symbol: 'USDT', decimals: 6 })],
      };
      render(<PasskeyAssetList rows={[tetherRow, etherRow]} currency="EUR" addresses={addresses('Ethereum & EVM')} />);
      const [tether, ether] = within(list()).getAllByTestId('passkey-asset-row');
      for (const [row, name, icon] of [
        [tether, /^Tether/, 'USDT'],
        [ether, /^Ether/, 'ETH'],
      ] as const) {
        // The row itself shows the icon of its asset.
        expect(within(row).getByTestId('passkey-asset-icon')).toHaveAttribute('data-icon', icon);
        fireEvent.click(within(row).getByRole('button', { name }));
        const panel = within(row).getByTestId('passkey-asset-address');
        expect(within(panel).getByText('Ethereum & EVM')).toBeInTheDocument();
        expect(within(panel).queryByRole('img', { name: 'Ethereum & EVM' })).not.toBeInTheDocument();
        expect(within(panel).queryByTestId('passkey-asset-icon')).not.toBeInTheDocument();
        expect(within(panel).getByRole('button', { name: 'Copy address Ethereum & EVM' })).toBeInTheDocument();
      }
    });

    it('shows the whole address in groups under a glass row, without the kind of address', () => {
      const offered = addresses('Bitcoin');
      renderGlass(<PasskeyAssetList rows={[rows[0]]} currency="EUR" addresses={offered} />);
      expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
      expect(screen.queryByTestId('passkey-asset-address')).toBeNull();
      fireEvent.click(within(list()).getByRole('button', { name: /^Bitcoin/ }));
      const panel = screen.getByTestId('passkey-asset-address');
      const { address } = offered.read() as { address: string };
      expect(within(panel).getByText('Address')).toBeInTheDocument();
      expect(within(panel).getByText((address.match(/.{1,4}/g) as string[]).join(' '))).toBeInTheDocument();
      expect(within(panel).queryByTestId('passkey-onchain-icon')).toBeNull();
      fireEvent.click(within(panel).getByRole('button', { name: 'Copy address Bitcoin' }));
      expect(offered.onCopy).toHaveBeenCalledWith(address);
      fireEvent.click(within(list()).getByRole('button', { name: /^Bitcoin/ }));
      // The panel folds away with its content (GlassReveal), hidden from sight and from the keyboard.
      expect(panel).not.toBeVisible();
    });

    it('offers the code of an address in a glass row only where the caller has a page for it', () => {
      const onShowCode = jest.fn();
      const glass = (offersCode: boolean) => (
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <PasskeyAssetList
            rows={[rows[0]]}
            currency="EUR"
            addresses={{ ...addresses('Bitcoin'), onShowCode: () => (offersCode ? onShowCode : undefined) }}
          />
        </GlassDesignContext.Provider>
      );
      const view = render(glass(true));
      fireEvent.click(within(list()).getByRole('button', { name: /^Bitcoin/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Show QR code Bitcoin' }));
      expect(onShowCode).toHaveBeenCalledTimes(1);
      view.rerender(glass(false));
      expect(screen.getByRole('button', { name: 'Copy address Bitcoin' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Show QR code/ })).toBeNull();
    });

    it('says in a glass row why an address cannot be shown, without a button for it', () => {
      const read = () => ({ label: 'Bitcoin', error: 'No address.' });
      const failing = { offers: () => true, read, onCopy: jest.fn() };
      renderGlass(<PasskeyAssetList rows={[rows[0]]} currency="EUR" addresses={failing} />);
      fireEvent.click(within(list()).getByRole('button', { name: /^Bitcoin/ }));
      const panel = screen.getByTestId('passkey-asset-address');
      expect(panel).toHaveTextContent('No address.');
      expect(within(panel).queryByRole('button')).toBeNull();
    });

    it('reads no address before a glass row is opened', () => {
      const offered = addresses('Bitcoin');
      renderGlass(<PasskeyAssetList rows={[rows[0]]} currency="EUR" addresses={offered} />);
      expect(offered.read).not.toHaveBeenCalled();
      const toggle = within(list()).getByRole('button', { name: /^Bitcoin/ });
      fireEvent.click(toggle);
      expect(offered.read).toHaveBeenCalled();
      // The fold carries the id the row names, and no other element does.
      const id = toggle.getAttribute('aria-controls') as string;
      const named = document.querySelectorAll(`[id="${id}"]`);
      expect(named).toHaveLength(1);
      expect(named[0]).toContainElement(screen.getByTestId('passkey-asset-details'));
    });

    it('folds the glass list from the third asset on', () => {
      renderGlass(<PasskeyAssetList rows={[rows[0], euroRow, rows[1]]} currency="EUR" />);
      expect(screen.getAllByTestId('passkey-asset-row')).toHaveLength(2);
      const fold = screen.getByRole('button', { name: 'Show all' });
      expect(fold).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(fold);
      expect(screen.getAllByTestId('passkey-asset-row')).toHaveLength(3);
      fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
      expect(screen.getAllByTestId('passkey-asset-row')).toHaveLength(2);
    });

    // The subtitle of a network adapter's row (Testnet) that only repeats the name.
    it.each([
      ['with icons', true, false, 1],
      ['in glass without icons', false, true, 1],
      ['without either', false, false, 2],
    ])('leaves out a subtitle that repeats the name %s', (_case, icons, glass, count) => {
      FeatureFlags.walletAssetIcons = icons;
      const element = (
        <PasskeyAssetList
          currency="EUR"
          networkRows={[{ network: 'a', title: 'Bitcoin', subtitle: 'Bitcoin', state: 'ready', balance: '1 sat' }]}
        />
      );
      if (glass) renderGlass(element);
      else render(element);
      expect(within(list()).getAllByText('Bitcoin')).toHaveLength(count);
    });

    it('shows no icon while the switch is off', () => {
      FeatureFlags.walletAssetIcons = false;
      render(<PasskeyAssetList rows={[rows[0], euroRow]} currency="EUR" addresses={addresses('Bitcoin')} />);
      const [bitcoin] = within(list()).getAllByTestId('passkey-asset-row');
      expect(screen.queryByTestId('passkey-asset-icon')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-asset-icon-placeholder')).not.toBeInTheDocument();
      fireEvent.click(within(bitcoin).getByRole('button', { name: /^Bitcoin/ }));
      const panel = within(bitcoin).getByTestId('passkey-asset-address');
      // No asset icon; the on-chain chain icon (switch walletOnchainIcon) is no asset icon.
      expect(within(panel).queryByRole('img', { name: (name) => name !== 'On-chain' })).not.toBeInTheDocument();
      expect(panel).toHaveTextContent('Bitcoin');
    });

    it('maps a symbol to the icon of the asset selectors, or to none', () => {
      expect(knownAssetIcon('BTC')).toBe('BTC');
      expect(knownAssetIcon('CHF')).toBe('CHF');
      expect(knownAssetIcon('XYZ')).toBeUndefined();
    });

    it('compares title and subtitle without case and outer spaces', () => {
      expect(repeatsTitle('Bitcoin', ' bitcoin ')).toBe(true);
      expect(repeatsTitle('Bitcoin', 'Bitcoin Testnet4')).toBe(false);
    });
  });

  // The compact row (phones from 320 px, the longer German texts): the name and the value share the row's width in one
  // grid. The name's column is never narrower than its longest word (minmax(min-content,1fr)), the value's column takes
  // the rest up to the value's whole width (minmax(0,max-content)) and the value wraps only inside it, with 8 px more
  // distance to the name than the icon has. jsdom does not lay out, so the classes that make this layout are asserted.
  describe('compact row layout', () => {
    const NAME_TRACK = 'minmax(min-content,1fr)';
    const VALUE_TRACK = 'minmax(0,max-content)';

    function expectShared(row: HTMLElement, value: HTMLElement): void {
      const name = within(row).getByTestId('passkey-asset-name');
      expect(name).toHaveClass('block', 'min-w-0', 'break-words');
      expect(value).toHaveClass('block', 'min-w-0', 'pl-2', 'text-right', 'break-words');
      for (const element of [name, value]) {
        for (const cut of ['truncate', 'whitespace-nowrap', 'text-ellipsis', 'overflow-hidden']) {
          expect(element).not.toHaveClass(cut);
        }
      }
      // Name and value are cells of the one grid row, the value right after the name, each in its own track.
      const header = name.parentElement as HTMLElement;
      expect(value.parentElement).toBe(header);
      expect(header).toHaveClass('grid', 'items-center', 'gap-2');
      expect(name.nextElementSibling).toBe(value);
      const template = Array.from(header.classList).find((item) => item.startsWith('grid-cols-['));
      const tracks = (template ?? '').slice('grid-cols-['.length, -1).split('_');
      // One track for every cell of the row, the name's and the value's at their places.
      expect(tracks).toHaveLength(header.children.length);
      const cells = Array.from(header.children);
      expect(tracks[cells.indexOf(name)]).toBe(NAME_TRACK);
      expect(tracks[cells.indexOf(value)]).toBe(VALUE_TRACK);
    }

    it('names the tracks of a row with and without icon and chevron', () => {
      expect(rowColumns(true, true)).toBe(`grid-cols-[auto_${NAME_TRACK}_${VALUE_TRACK}_auto]`);
      expect(rowColumns(true, false)).toBe(`grid-cols-[auto_${NAME_TRACK}_${VALUE_TRACK}]`);
      expect(rowColumns(false, true)).toBe(`grid-cols-[${NAME_TRACK}_${VALUE_TRACK}_auto]`);
      expect(rowColumns(false, false)).toBe(`grid-cols-[${NAME_TRACK}_${VALUE_TRACK}]`);
    });

    it.each([
      ['0.00000001 BTC', '1'],
      ['0.00125 BTC', '125000'],
      ['12345.67890123 BTC', '1234567890123'],
    ])('lays out a registry row with %s the same way', (shown, balance) => {
      render(
        <PasskeyAssetList
          rows={[{ ...rows[0], holding: { ...rows[0].holding, balance } }]}
          currency="EUR"
          addresses={{ offers: () => true, read: () => ({ label: 'Bitcoin', address: 'bc1q' }), onCopy: jest.fn() }}
        />,
      );
      const row = within(list()).getByTestId('passkey-asset-row');
      const value = within(row).getByTestId('passkey-asset-value');
      expectShared(row, value);
      // The whole balance and its unit, never shortened.
      expect(value).toHaveTextContent(shown);
    });

    it('lays out every state of a network row the same way, the unavailable sentence in its own column', () => {
      FeatureFlags.walletAssetIcons = true;
      const subtitle = 'Bitcoin Testnet (Mutinynet)';
      render(
        <PasskeyAssetList
          currency="CHF"
          networkRows={[
            {
              network: 'mutinynet',
              title: 'Bitcoin',
              subtitle,
              symbol: 'BTC',
              state: 'ready',
              balance: '2,000,000 sats',
            },
            {
              network: 'waystone',
              title: 'Bitcoin',
              subtitle: 'Waystone',
              symbol: 'BTC',
              state: 'unavailable',
              detail: 'Waystone ist für diese Wallet gerade nicht verfügbar.',
            },
            { network: 'a', title: 'A', subtitle: 'A', state: 'error', detail: 'The DFX server did not answer.' },
            { network: 'b', title: 'B', subtitle: 'B', state: 'loading' },
          ]}
        />,
      );
      const [ready, unavailable, error, loading] = within(list()).getAllByTestId('passkey-asset-row');
      expectShared(ready, within(ready).getByTestId('passkey-asset-value'));
      expect(within(ready).getByTestId('passkey-asset-balance')).toHaveTextContent('2,000,000 sats');
      const sentence = within(unavailable).getByTestId('passkey-asset-unavailable');
      expectShared(unavailable, sentence);
      expect(sentence).toHaveTextContent('Waystone ist für diese Wallet gerade nicht verfügbar.');
      // The asset and its network: Bitcoin, with Waystone as the caption under it.
      expect(within(unavailable).getByTestId('passkey-asset-name')).toHaveTextContent(/^BitcoinWaystone$/);
      expectShared(loading, within(loading).getByRole('status'));
      // An error without Try again: its sentence on the line under the name, the value's cell empty.
      const line = within(error).getByTestId('passkey-asset-error');
      expect(line).toHaveClass('col-[2/-1]');
      expect(within(line).getByRole('alert')).toHaveTextContent('The DFX server did not answer.');
      expect(within(error).queryByRole('button')).toBeNull();
    });

    // The error of a network row with Try again (a failed Mutinynet read, a Waystone start that failed): beside the
    // name and the value, sentence and button left the sentence a column of a few letters on a phone. They take a line
    // of their own, from the name's column to the end of the row, the sentence wrapping at its spaces and the button
    // beside it or under it.
    it.each([
      [true, 'col-[2/-1]'],
      [false, 'col-span-full'],
    ])('puts the error and Try again on a line of their own under the name (icons %s)', (icons, span) => {
      FeatureFlags.walletAssetIcons = icons;
      const retry = jest.fn();
      const sentence = 'Deine Bitcoin-Testnet-Adresse konnte nicht geladen werden.';
      render(
        <PasskeyAssetList
          currency="CHF"
          networkRows={[
            {
              network: 'mutinynet',
              title: 'Bitcoin',
              subtitle: 'Bitcoin Testnet (Mutinynet)',
              symbol: 'BTC',
              state: 'error',
              detail: sentence,
              onRetry: retry,
            },
          ]}
        />,
      );
      const row = within(list()).getByTestId('passkey-asset-row');
      const header = within(row).getByTestId('passkey-asset-name').parentElement as HTMLElement;
      // The first line: icon (with icons), name and the empty value cell; no chevron and no button beside them.
      expect(header).toHaveClass(rowColumns(icons, false));
      const value = within(row).getByTestId('passkey-asset-value');
      expect(value).toBeEmptyDOMElement();
      expect(value).toHaveAttribute('aria-hidden', 'true');
      // The line of its own: the last cell of the grid, spanning from the name's column to the end.
      const line = within(row).getByTestId('passkey-asset-error');
      expect(line.parentElement).toBe(header);
      expect(header.lastElementChild).toBe(line);
      expect(line).toHaveClass(span, 'flex', 'flex-wrap', 'min-w-0');
      const alert = within(line).getByRole('alert');
      expect(alert).toHaveTextContent(sentence);
      expect(alert).toHaveClass('min-w-0', 'flex-[1_1_12rem]', 'break-words');
      expect(alert).not.toHaveClass('truncate');
      const button = within(line).getByRole('button', { name: 'Try again' });
      expect(button).toHaveClass('shrink-0');
      fireEvent.click(button);
      expect(retry).toHaveBeenCalledTimes(1);
    });

    it('names the line under the name by the columns of the row', () => {
      expect(belowColumns(true)).toBe('col-[2/-1]');
      expect(belowColumns(false)).toBe('col-span-full');
    });
  });

  it('shows a skeleton with an accessible note while loading', () => {
    render(<PasskeyAssetList currency="CHF" />);
    const skeleton = screen.getByTestId('passkey-assets-skeleton');
    expect(skeleton).toHaveAttribute('aria-busy', 'true');
    expect(skeleton).toHaveTextContent('Loading assets');
  });
});
