// The home page of the wallet on Testnet (switch walletExpertMode, passkey-testnet-home.tsx): only Bitcoin Testnet
// (Mutinynet) and Waystone, test coins without value, and Waystone's Receive and Send leading to the wallet's own pages.
const mockAllowed = jest.fn();
const mockSection = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));
jest.mock('../util/waystone-wallet', () => ({ waystoneEnvironmentAllowed: () => mockAllowed() }));
jest.mock('../components/home/wallet/passkey-waystone', () => ({
  __esModule: true,
  default: (props: { busy: boolean; onAction: (sheet: string) => void; fallback: JSX.Element }) => {
    mockSection(props);
    if (!mockAllowed()) return props.fallback;
    return (
      <div data-testid="waystone-section-stub" data-busy={String(props.busy)}>
        <button type="button" onClick={() => props.onAction('receive')}>
          Receive on the section
        </button>
      </div>
    );
  },
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyTestnetHome from '../components/home/wallet/passkey-testnet-home';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';

const SESSION = { token: 'token-1', credentialId: 'c', bitcoinNetwork: 'mainnet' } as unknown as OpenPasskey;

beforeEach(() => {
  mockAllowed.mockReturnValue(true);
  mockSection.mockReset();
});

describe('PasskeyTestnetHome', () => {
  it('names Testnet, says the coins have no value and lists Mutinynet as unavailable beside the Waystone section', () => {
    const onAction = jest.fn();
    render(<PasskeyTestnetHome open={SESSION} walletApi={{}} busy online onAction={onAction} />);
    const section = screen.getByRole('region', { name: 'Testnet' });
    expect(section).toHaveTextContent('TEST NETWORK – no value');
    const rows = within(section).getAllByTestId('passkey-testnet-network');
    // Waystone is its section here; its unavailable entry is only the section's fallback.
    expect(rows.map((row) => row.getAttribute('data-network'))).toEqual(['mutinynet']);
    expect(rows[0]).toHaveTextContent('Bitcoin Testnet (Mutinynet) is not available for this wallet right now.');
    expect(screen.getByTestId('waystone-section-stub')).toHaveAttribute('data-busy', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Receive on the section' }));
    expect(onAction).toHaveBeenCalledWith('waystone', 'receive');
    // No Mainnet total, chart, asset list or history on this page.
    expect(screen.queryByText(/CHF|EUR|USD/)).toBeNull();
  });

  it('lists Waystone as unavailable where its section shows nothing, and offline', () => {
    mockAllowed.mockReturnValue(false);
    const view = render(<PasskeyTestnetHome open={SESSION} walletApi={{}} busy={false} online onAction={jest.fn()} />);
    const networks = () =>
      screen.getAllByTestId('passkey-testnet-network').map((row) => row.getAttribute('data-network'));
    expect(networks()).toEqual(['mutinynet', 'waystone']);
    expect(screen.queryByTestId('waystone-section-stub')).toBeNull();
    view.unmount();
    mockSection.mockReset();
    mockAllowed.mockReturnValue(true);
    render(<PasskeyTestnetHome open={SESSION} walletApi={{}} busy={false} online={false} onAction={jest.fn()} />);
    expect(networks()).toEqual(['mutinynet', 'waystone']);
    expect(mockSection).not.toHaveBeenCalled();
  });
});
