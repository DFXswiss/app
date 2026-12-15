import type { WalletRegistryAsset } from '@dfx.swiss/react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyAssetList from '../components/home/wallet/passkey-asset-list';
import type { AssetRow, FiatHoldingRow } from '../components/home/wallet/passkey-portfolio';
import { formatMoney } from '../components/home/wallet/passkey-price';
import { FeatureFlags } from '../config/feature-flags';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string) => text,
  }),
}));

const BTC: WalletRegistryAsset = {
  id: 'Bitcoin:BTC',
  network: 'Bitcoin',
  family: 'bitcoin',
  symbol: 'BTC',
  name: 'Bitcoin',
  decimals: 8,
  type: 'native',
  contractAddress: null,
  send: true,
  receive: true,
  sortOrder: 1,
};
const ETH: WalletRegistryAsset = {
  ...BTC,
  id: 'Ethereum:ETH',
  network: 'Ethereum',
  symbol: 'ETH',
  name: 'Ether',
  decimals: 18,
};

const rows: AssetRow[] = [
  {
    asset: BTC,
    network: { id: 'Bitcoin', name: 'Bitcoin Mainnet', family: 'bitcoin', testnet: false },
    holding: { assetId: BTC.id, source: 'chain', balance: '150000', value: 1200.5, state: 'synced', testValue: false },
  },
  {
    asset: ETH,
    holding: { assetId: ETH.id, source: 'chain', balance: null, value: null, state: 'syncing', testValue: false },
  },
];

function list(): HTMLElement {
  return screen.getByRole('region', { name: 'Your assets' });
}

describe('PasskeyAssetList', () => {
  it('shows each registry asset with its network, balance and value', () => {
    render(<PasskeyAssetList rows={rows} currency="EUR" />);
    const items = within(list()).getAllByTestId('passkey-asset-row');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAttribute('data-state', 'synced');
    expect(items[0]).toHaveTextContent('Bitcoin');
    expect(items[0]).toHaveTextContent('Bitcoin Mainnet');
    expect(items[0]).toHaveTextContent('0.0015 BTC');
    expect(items[0]).toHaveTextContent('€ 1,200.50');
  });

  it('says syncing instead of a zero for a holding that syncs, and names the network by its key without a registry entry', () => {
    render(<PasskeyAssetList rows={rows} currency="CHF" />);
    const syncing = within(list()).getAllByTestId('passkey-asset-row')[1];
    expect(syncing).toHaveAttribute('data-state', 'syncing');
    expect(syncing).toHaveTextContent('Ether');
    expect(syncing).toHaveTextContent('Ethereum');
    expect(syncing).toHaveTextContent('Syncing…');
    expect(syncing).not.toHaveTextContent('0');
    expect(within(syncing).queryByText(/CHF/)).not.toBeInTheDocument();
  });

  it('shows the EUR and CHF balances as money, with their value only in another display currency', () => {
    const fiatRows: FiatHoldingRow[] = [
      {
        fiat: 'EUR',
        holding: {
          assetId: 'fiat:EUR',
          source: 'fiat',
          balance: '1250',
          value: 12.5,
          state: 'synced',
          testValue: false,
        },
      },
      {
        fiat: 'CHF',
        holding: {
          assetId: 'fiat:CHF',
          source: 'fiat',
          balance: '2000',
          value: 21.3,
          state: 'stale',
          testValue: false,
        },
      },
    ];
    render(<PasskeyAssetList rows={[rows[0], ...fiatRows]} currency="EUR" />);
    const [, euro, franc] = within(list()).getAllByTestId('passkey-asset-row');
    expect(euro).toHaveAttribute('data-source', 'fiat');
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
    render(
      <PasskeyAssetList
        rows={[
          {
            fiat: 'CHF',
            holding: {
              assetId: 'fiat:CHF',
              source: 'fiat',
              balance: null,
              value: null,
              state: 'syncing',
              testValue: false,
            },
          },
        ]}
        currency="CHF"
      />,
    );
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

  describe('with the addresses of the open wallet', () => {
    const fiatRow: FiatHoldingRow = {
      fiat: 'EUR',
      holding: { assetId: 'fiat:EUR', source: 'fiat', balance: '1250', value: 12.5, state: 'synced', testValue: false },
    };
    const etherRow: AssetRow = {
      asset: ETH,
      network: { id: 'Ethereum', name: 'Ethereum', family: 'evm', testnet: false },
      holding: { assetId: ETH.id, source: 'chain', balance: '0', value: 0, state: 'synced', testValue: false },
    };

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
      const shown = addresses(['bitcoin', 'evm']);
      render(<PasskeyAssetList rows={[...rows, etherRow, fiatRow]} currency="EUR" addresses={shown} />);
      const [bitcoin, syncing, ether, euro] = within(list()).getAllByTestId('passkey-asset-row');
      expect(within(bitcoin).getByRole('button', { name: /^Bitcoin/ })).toHaveAttribute('aria-expanded', 'false');
      expect(within(ether).getByRole('button', { name: /^Ether/ })).toHaveAttribute('aria-expanded', 'false');
      // A row without a registry network, and a fiat balance, have no address to show.
      expect(within(syncing).queryByRole('button')).not.toBeInTheDocument();
      expect(within(euro).queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-asset-address')).not.toBeInTheDocument();
      expect(shown.read).not.toHaveBeenCalled();
      expect(shown.offers).toHaveBeenCalledWith('Bitcoin', 'bitcoin');
      expect(shown.offers).toHaveBeenCalledWith('Ethereum', 'evm');
    });

    it('shows the address of the row family with a copy button and its note once the row is expanded', () => {
      const shown = addresses(['bitcoin', 'evm']);
      render(<PasskeyAssetList rows={rows} currency="EUR" addresses={shown} />);
      const [bitcoin] = within(list()).getAllByTestId('passkey-asset-row');
      const toggle = within(bitcoin).getByRole('button', { name: /^Bitcoin/ });
      fireEvent.click(toggle);

      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const panel = within(bitcoin).getByTestId('passkey-asset-address');
      expect(toggle).toHaveAttribute('aria-controls', panel.id);
      expect(shown.read).toHaveBeenCalledWith('bitcoin');
      expect(panel).toHaveTextContent('Bitcoin Mainnet');
      expect(within(panel).getByTitle('bc1qexampleaddress0000000000000000000wallet')).toHaveTextContent(
        'bc1qexampl…00wallet',
      );
      expect(within(panel).getByTestId('note')).toHaveTextContent('All used');
      fireEvent.click(within(panel).getByRole('button', { name: 'Copy address Bitcoin Mainnet' }));
      expect(shown.onCopy).toHaveBeenCalledWith('bc1qexampleaddress0000000000000000000wallet');

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle).not.toHaveAttribute('aria-controls');
      expect(within(bitcoin).queryByTestId('passkey-asset-address')).not.toBeInTheDocument();
    });

    it('says why an address cannot be shown, without a copy button, and expands each row on its own', () => {
      const shown = addresses(['bitcoin', 'evm']);
      render(<PasskeyAssetList rows={[rows[0], etherRow]} currency="EUR" addresses={{ ...shown, note: undefined }} />);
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
      const sparkRow: AssetRow = {
        asset: { ...BTC, id: 'Spark:BTC', network: 'Spark', family: 'spark' },
        network: { id: 'Spark', name: 'Spark', family: 'spark', testnet: false },
        holding: { assetId: 'Spark:BTC', source: 'chain', balance: '0', value: 0, state: 'synced', testValue: false },
      };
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

    it('does not expand a row of a family the wallet does not offer', () => {
      render(<PasskeyAssetList rows={[rows[0], etherRow]} currency="EUR" addresses={addresses(['bitcoin'])} />);
      const [bitcoin, ether] = within(list()).getAllByTestId('passkey-asset-row');
      expect(within(bitcoin).getByRole('button', { name: /^Bitcoin/ })).toBeInTheDocument();
      expect(within(ether).queryByRole('button')).not.toBeInTheDocument();
    });
  });

  it('shows a skeleton with an accessible note while loading', () => {
    render(<PasskeyAssetList currency="CHF" />);
    const skeleton = screen.getByTestId('passkey-assets-skeleton');
    expect(skeleton).toHaveAttribute('aria-busy', 'true');
    expect(skeleton).toHaveTextContent('Loading assets');
  });
});
