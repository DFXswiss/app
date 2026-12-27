import { render, screen } from '@testing-library/react';
import PasskeyWalletActions from '../components/home/wallet/passkey-wallet-actions';
import PasskeyWalletHistory, { PasskeyTx } from '../components/home/wallet/passkey-wallet-history';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_: string, text: string) => text }),
}));

const buttonPath = (name: string): string | null | undefined =>
  screen.getByRole('button', { name }).querySelector('path')?.getAttribute('d');

const historyPath = (type: PasskeyTx['type'], direction: PasskeyTx['direction']): string | null | undefined => {
  const { container, unmount } = render(
    <PasskeyWalletHistory
      history={{
        items: [{ type, direction, title: 'Row', date: '2026-11-06', amount: '1 BTC', fiatValue: '1 CHF' }],
        hasMore: false,
      }}
    />,
  );
  const path = container.querySelector('path')?.getAttribute('d');
  unmount();
  return path;
};

describe('Passkey wallet actions', () => {
  it('shows Receive as an arrow from top-left to bottom-right and Send as one from bottom-left to top-right', () => {
    render(<PasskeyWalletActions onAction={() => undefined} />);
    expect(buttonPath('Receive')).toBe('M7 7L17 17M17 9V17H9');
    expect(buttonPath('Send')).toBe('M7 17L17 7M9 7h8v8');
  });

  it('uses the same arrows as the history rows', () => {
    render(<PasskeyWalletActions onAction={() => undefined} />);
    const receive = buttonPath('Receive');
    const send = buttonPath('Send');
    expect(historyPath('receive', 'in')).toBe(receive);
    expect(historyPath('send', 'out')).toBe(send);
  });
});
