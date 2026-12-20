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

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { modeLoading, resetModeState } from '../components/home/wallet/passkey-network-mode';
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

  describe('Mutinynet of the unlocked wallet', () => {
    function deferred<T>() {
      let resolve: (value: T) => void = () => undefined;
      let reject: (reason: unknown) => void = () => undefined;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    }
    const mutinynetRow = () => screen.getAllByTestId('passkey-testnet-network')[0];

    beforeEach(() => resetModeState());

    it('shows its balance once wallet-api answered and opens Receive with Mutinynet chosen', async () => {
      const answer = deferred<{ address: string; balanceSats: number } | undefined>();
      const read = jest.fn(() => answer.promise);
      const onAction = jest.fn();
      const view = render(
        <PasskeyTestnetHome open={SESSION} walletApi={{}} busy={false} online onAction={onAction} mutinynet={read} />,
      );
      expect(mutinynetRow()).toHaveAttribute('data-state', 'loading');
      expect(within(mutinynetRow()).getByRole('status')).toHaveTextContent('Loading balance …');
      expect(within(mutinynetRow()).getByRole('button', { name: 'Receive' })).toBeDisabled();
      await act(async () => answer.resolve({ address: 'tb1qown', balanceSats: 125000 }));
      expect(mutinynetRow()).toHaveAttribute('data-state', 'ready');
      expect(within(mutinynetRow()).getByTestId('passkey-testnet-mutinynet-balance')).toHaveTextContent('0.00125 BTC');
      fireEvent.click(within(mutinynetRow()).getByRole('button', { name: 'Receive' }));
      expect(onAction).toHaveBeenCalledWith('mutinynet', 'receive');
      expect(read).toHaveBeenCalledTimes(1);
      // While a payment of the wallet is being submitted, Receive waits.
      view.rerender(
        <PasskeyTestnetHome open={SESSION} walletApi={{}} busy online={true} onAction={onAction} mutinynet={read} />,
      );
      expect(within(mutinynetRow()).getByRole('button', { name: 'Receive' })).toBeDisabled();
    });

    it('lists it as unavailable where wallet-api does not offer it, and asks nothing offline', async () => {
      const read = jest.fn().mockResolvedValue(undefined);
      const view = render(
        <PasskeyTestnetHome open={SESSION} walletApi={{}} busy={false} online onAction={jest.fn()} mutinynet={read} />,
      );
      await act(async () => undefined);
      expect(mutinynetRow()).toHaveAttribute('data-state', 'unavailable');
      expect(mutinynetRow()).toHaveTextContent(
        'Bitcoin Testnet (Mutinynet) is not available for this wallet right now.',
      );
      view.unmount();
      read.mockClear();
      render(
        <PasskeyTestnetHome
          open={SESSION}
          walletApi={{}}
          busy={false}
          online={false}
          onAction={jest.fn()}
          mutinynet={read}
        />,
      );
      expect(read).not.toHaveBeenCalled();
      expect(mutinynetRow()).toHaveAttribute('data-state', 'unavailable');
    });

    it('says when the read failed and reads again on Try again', async () => {
      const read = jest
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue({ address: 'tb1qown', balanceSats: 0 });
      render(
        <PasskeyTestnetHome open={SESSION} walletApi={{}} busy={false} online onAction={jest.fn()} mutinynet={read} />,
      );
      await act(async () => undefined);
      expect(mutinynetRow()).toHaveAttribute('data-state', 'error');
      expect(within(mutinynetRow()).getByRole('alert')).toHaveTextContent(
        'Your Bitcoin Testnet address could not be loaded.',
      );
      await act(async () => fireEvent.click(within(mutinynetRow()).getByRole('button', { name: 'Try again' })));
      expect(read).toHaveBeenCalledTimes(2);
      expect(mutinynetRow()).toHaveAttribute('data-state', 'ready');
      expect(within(mutinynetRow()).getByTestId('passkey-testnet-mutinynet-balance')).toHaveTextContent('0 BTC');
    });

    it('drops an answer or a failure that arrives after the shown mode changed', async () => {
      const first = deferred<{ address: string; balanceSats: number } | undefined>();
      const second = deferred<{ address: string; balanceSats: number } | undefined>();
      const read = jest.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      const view = render(
        <PasskeyTestnetHome open={SESSION} walletApi={{}} busy={false} online onAction={jest.fn()} mutinynet={read} />,
      );
      act(() => modeLoading('token-2'));
      await act(async () => first.resolve({ address: 'tb1qold', balanceSats: 1 }));
      expect(mutinynetRow()).toHaveAttribute('data-state', 'loading');
      view.unmount();
      render(
        <PasskeyTestnetHome open={SESSION} walletApi={{}} busy={false} online onAction={jest.fn()} mutinynet={read} />,
      );
      act(() => modeLoading('token-3'));
      await act(async () => second.reject(new Error('late')));
      expect(mutinynetRow()).toHaveAttribute('data-state', 'loading');
    });
  });
});
