import type { WalletRegistryAsset } from '@dfx.swiss/react';
import { render, screen, within } from '@testing-library/react';
import PasskeyAssetList from '../components/home/wallet/passkey-asset-list';
import type { AssetRow, FiatHoldingRow } from '../components/home/wallet/passkey-portfolio';
import { formatMoney } from '../components/home/wallet/passkey-price';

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

  it('shows a skeleton with an accessible note while loading', () => {
    render(<PasskeyAssetList currency="CHF" />);
    const skeleton = screen.getByTestId('passkey-assets-skeleton');
    expect(skeleton).toHaveAttribute('aria-busy', 'true');
    expect(skeleton).toHaveTextContent('Loading assets');
  });
});
