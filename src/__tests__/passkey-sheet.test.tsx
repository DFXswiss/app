import { fireEvent, render, screen } from '@testing-library/react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import PasskeySheet, { focusSheetUnlessInside, SheetPageContext } from '../components/home/wallet/passkey-sheet';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_: string, text: string) => text }),
}));

describe('PasskeySheet', () => {
  it('marks the header and close control only in the glass scope', () => {
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeySheet title="Settings" onClose={jest.fn()} />
      </GlassDesignContext.Provider>,
    );
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toHaveAttribute('data-glass', 'close');
    expect(close.parentElement).toHaveAttribute('data-glass', 'sheet-head');
  });

  it('is the content of a wallet page with the title and the way back of the page', () => {
    const leave = jest.fn();
    const stepBack = jest.fn();
    const onClose = jest.fn();
    const view = (props: { title: string; busy?: boolean; onBack?: () => void }) => (
      <PasskeyWalletPage title="Page" onBack={leave}>
        <SheetPageContext.Provider value>
          <PasskeySheet onClose={onClose} {...props}>
            <p>Content</p>
          </PasskeySheet>
        </SheetPageContext.Provider>
      </PasskeyWalletPage>
    );
    const { rerender } = render(view({ title: 'Wallets' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(screen.getByText('Content').parentElement).toHaveClass('passkey-step');
    const back = () => screen.getByRole('button', { name: 'Back' });
    expect(screen.getByRole('region', { name: 'Wallets' })).toBeInTheDocument();
    fireEvent.click(back());
    expect(leave).toHaveBeenCalledTimes(1);

    rerender(view({ title: 'Wallet', onBack: stepBack }));
    expect(screen.getByRole('region', { name: 'Wallet' })).toBeInTheDocument();
    fireEvent.click(back());
    expect(stepBack).toHaveBeenCalledTimes(1);
    const other = jest.fn();
    rerender(view({ title: 'Wallet', onBack: other, busy: true }));
    expect(back()).toBeDisabled();
    rerender(view({ title: 'Wallet', onBack: other }));
    fireEvent.click(back());
    expect(other).toHaveBeenCalledTimes(1);
    expect(stepBack).toHaveBeenCalledTimes(1);
    rerender(view({ title: 'Wallets' }));
    fireEvent.click(back());
    expect(leave).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('focuses the dialog, traps Tab and restores focus after close', () => {
    const previous = document.createElement('button');
    document.body.appendChild(previous);
    previous.focus();
    const onClose = jest.fn();
    const { unmount } = render(
      <PasskeySheet title="Settings" onClose={onClose}>
        <button>First</button>
        <button>Last</button>
      </PasskeySheet>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).not.toHaveAttribute('data-glass');
    expect(close.parentElement).not.toHaveAttribute('data-glass');
    expect(dialog).toHaveClass('bg-white');
    expect(dialog).not.toHaveAttribute('data-glass');
    const last = screen.getByRole('button', { name: 'Last' });
    expect(dialog).toHaveFocus();
    screen.getByRole('button', { name: 'First' }).focus();
    const middleTab = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    document.dispatchEvent(middleTab);
    expect(middleTab.defaultPrevented).toBe(false);
    dialog.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(previous).toHaveFocus();
    previous.remove();
  });

  it('does nothing when the sheet node is missing', () => {
    const before = document.activeElement;
    expect(() => focusSheetUnlessInside(null)).not.toThrow();
    expect(document.activeElement).toBe(before);
  });

  it('keeps an auto-focused child and focuses the dialog when nothing inside has focus', () => {
    const { unmount } = render(
      <PasskeySheet title="Enter address" onClose={() => undefined}>
        <input aria-label="Bitcoin address" autoFocus />
      </PasskeySheet>,
    );
    expect(screen.getByRole('textbox', { name: 'Bitcoin address' })).toHaveFocus();
    unmount();

    render(
      <PasskeySheet title="Receive" onClose={() => undefined}>
        <button>First</button>
      </PasskeySheet>,
    );
    expect(screen.getByRole('dialog', { name: 'Receive' })).toHaveFocus();
  });

  it('closes on backdrop and close button, but not on the dialog', () => {
    const onClose = jest.fn();
    render(
      <PasskeySheet title="Receive" onClose={onClose}>
        Content
      </PasskeySheet>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Receive' });
    fireEvent.mouseDown(dialog);
    expect(onClose).not.toHaveBeenCalled();
    if (!dialog.parentElement) throw new Error('Missing backdrop');
    expect(fireEvent.mouseDown(dialog.parentElement)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('prevents Tab in a dialog without enabled controls', () => {
    render(<PasskeySheet title="Locked" onClose={() => undefined} />);
    screen.getByRole('button', { name: 'Close' }).setAttribute('disabled', '');
    const event = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('closes safely when no element held focus before opening', () => {
    const active = jest.spyOn(document, 'activeElement', 'get').mockReturnValue(null);
    const { unmount } = render(<PasskeySheet title="Settings" onClose={() => undefined} />);
    active.mockRestore();
    expect(() => unmount()).not.toThrow();
  });

  it('does not focus an origin that was removed with the underlying screen', () => {
    const previous = document.createElement('button');
    document.body.appendChild(previous);
    previous.focus();
    const focus = jest.spyOn(previous, 'focus');
    const { unmount } = render(<PasskeySheet title="Enter recipient" onClose={() => undefined} />);
    previous.remove();
    unmount();
    expect(focus).not.toHaveBeenCalled();
  });

  it('restores an explicitly supplied focus target', () => {
    const origin = document.createElement('button');
    document.body.appendChild(origin);
    const { unmount } = render(<PasskeySheet title="Address book" onClose={() => undefined} returnFocus={origin} />);
    unmount();
    expect(origin).toHaveFocus();
    origin.remove();
  });
});
