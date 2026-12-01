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
      <PasskeyWalletPage title="Buy" onBack={onBack}>
        <p>content</p>
      </PasskeyWalletPage>,
    );
    expect(document.title).toBe('Buy · DFX t:Wallet');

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

  it('keeps a hand-off title out of the header and focuses the title in the centered content', () => {
    render(
      <PasskeyWalletPage title="Sell" titleInContent onBack={jest.fn()}>
        <div className="fixed inset-0">
          <h1 id="passkey-wallet-page-title" tabIndex={-1}>
            Sell
          </h1>
        </div>
      </PasskeyWalletPage>,
    );

    const heading = screen.getByRole('heading', { level: 1, name: 'Sell' });
    expect(heading).toHaveFocus();
    const header = screen.getByRole('button', { name: 't:Back' }).parentElement;
    expect(header).not.toContainElement(heading);
    expect(header).toHaveClass('relative', 'z-10');
    expect(screen.getByRole('region', { name: 'Sell' })).not.toHaveClass('flex', 'flex-1', 'min-h-0');
    expect(heading.parentElement?.parentElement).toHaveClass('pb-8');
  });

  it('shows the short Receive heading while the accessible page name stays the long title', () => {
    render(
      <PasskeyWalletPage title="Receive Bitcoin to my address" heading="Receive" fit onBack={jest.fn()}>
        <p>address</p>
      </PasskeyWalletPage>,
    );

    const heading = screen.getByRole('heading', { level: 1, name: 'Receive Bitcoin to my address' });
    expect(heading).toHaveTextContent('Receive');
    expect(heading).toHaveAttribute('aria-label', 'Receive Bitcoin to my address');
    const region = screen.getByRole('region', { name: 'Receive Bitcoin to my address' });
    expect(region).toContainElement(screen.getByText('address'));
    expect(region).not.toHaveAttribute('aria-labelledby');
    expect(region).toHaveClass('overflow-x-hidden');
    expect(document.title).toBe('Receive Bitcoin to my address · DFX t:Wallet');
  });
});
