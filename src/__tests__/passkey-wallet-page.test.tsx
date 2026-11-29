import { fireEvent, render, screen } from '@testing-library/react';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => `t:${text}` }),
}));

describe('PasskeyWalletPage', () => {
  beforeEach(() => {
    document.title = 'DFX Services';
  });

  it('names the page in the heading and the document title, focuses the heading and goes back', () => {
    const onBack = jest.fn();
    const view = render(
      <PasskeyWalletPage title="Send" onBack={onBack}>
        <p>content</p>
      </PasskeyWalletPage>,
    );

    const heading = screen.getByRole('heading', { level: 1, name: 'Send' });
    expect(heading).toHaveFocus();
    expect(screen.getByRole('region', { name: 'Send' })).toContainElement(screen.getByText('content'));
    expect(document.title).toBe('Send · DFX t:Wallet');

    fireEvent.click(screen.getByRole('button', { name: 't:Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);

    view.rerender(
      <PasskeyWalletPage title="Pay" onBack={onBack}>
        <p>content</p>
      </PasskeyWalletPage>,
    );
    expect(document.title).toBe('Pay · DFX t:Wallet');

    view.unmount();
    expect(document.title).toBe('DFX Services');
  });

  it('disables Back while a run is busy', () => {
    const onBack = jest.fn();
    render(<PasskeyWalletPage title="Sell" busy onBack={onBack} />);
    const back = screen.getByRole('button', { name: 't:Back' });
    expect(back).toBeDisabled();
    fireEvent.click(back);
    expect(onBack).not.toHaveBeenCalled();
  });
});
