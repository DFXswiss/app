import { fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import PasskeyWalletActions, { type WalletAction } from '../components/home/wallet/passkey-wallet-actions';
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
    expect(screen.getByRole('button', { name: 'Receive' })).not.toHaveAttribute('data-glass');
    expect(screen.getByRole('button', { name: 'Send' })).not.toHaveAttribute('data-glass');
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

  it('keeps the existing labels and does not render Scan without the glass scope', () => {
    render(<PasskeyWalletActions focused="Receive" onAction={jest.fn()} />);
    const actions = screen.getByRole('navigation', { name: 'Actions' });
    expect(within(actions).getAllByRole('button')).toHaveLength(2);
    expect(within(actions).getByText('Receive')).not.toHaveClass('sr-only');
    expect(within(actions).getByText('Send')).not.toHaveClass('sr-only');
    expect(within(actions).getByRole('button', { name: 'Receive' })).toHaveFocus();
  });

  it('disables the three glass dock actions while busy', () => {
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyWalletActions busy onAction={jest.fn()} />
      </GlassDesignContext.Provider>,
    );
    const actions = within(screen.getByRole('navigation', { name: 'Actions' }));
    for (const name of ['Receive', 'Scan', 'Send']) {
      expect(actions.getByRole('button', { name })).toBeDisabled();
      expect(actions.getByRole('button', { name })).toHaveAttribute(
        'data-glass',
        name === 'Scan' ? 'primary' : 'dock-action',
      );
      if (name !== 'Scan') expect(actions.getByText(name)).not.toHaveClass('sr-only');
    }
  });

  it.each([
    ['Scan', 'Send'],
    ['Send', 'Send'],
    ['Receive', 'Receive'],
  ] as const)('opens %s through the existing wallet action and restores its focus', (name, action) => {
    const origin = { current: new Set<string>() };
    const onAction = jest.fn();
    const dock = (focused?: WalletAction) => (
      <StrictMode>
        <GlassDesignContext.Provider value={origin}>
          <PasskeyWalletActions focused={focused} onAction={onAction} />
        </GlassDesignContext.Provider>
      </StrictMode>
    );
    const { unmount } = render(dock());
    fireEvent.click(screen.getByRole('button', { name, exact: true }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith(action);
    unmount();

    const returned = render(dock(action));
    expect(screen.getByRole('button', { name, exact: true })).toHaveFocus();
    returned.unmount();
    render(dock(action));
    expect(screen.getByRole('button', { name, exact: true })).toHaveFocus();
  });
});

describe('Wallet bank choices', () => {
  const origin = { current: new Set<string>() };
  const onAction = jest.fn();
  const onChoose = jest.fn();
  const onBuy = jest.fn();
  const onSell = jest.fn();
  function home(buy = true, sell = true, busy = false) {
    return (
      <GlassDesignContext.Provider value={origin}>
        <PasskeyWalletActions
          onAction={onAction}
          onChoose={onChoose}
          onBuy={buy ? onBuy : undefined}
          onSell={sell ? onSell : undefined}
          busy={busy}
        />
      </GlassDesignContext.Provider>
    );
  }

  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['Receive or buy', 'Receive'],
    ['Send or sell', 'Send'],
  ])('opens the selection of %s as a page, not as a sheet', (name, action) => {
    render(home());
    const trigger = screen.getByRole('button', { name });
    expect(trigger).not.toHaveAttribute('aria-haspopup');
    fireEvent.click(trigger);
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith(action);
    expect(screen.queryByRole('dialog')).toBeNull();
    for (const other of [onAction, onBuy, onSell]) expect(other).not.toHaveBeenCalled();
  });

  it('opens the page itself where the bank trade is not offered', () => {
    const view = render(home(false, true));
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    expect(onAction).toHaveBeenLastCalledWith('Receive');
    view.rerender(home(true, false));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onAction).toHaveBeenLastCalledWith('Send');
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
    expect(onAction).toHaveBeenCalledTimes(3);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('takes no press while busy and ignores the bank trade in the plain layout', () => {
    const view = render(home(true, true, true));
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
    view.rerender(<PasskeyWalletActions onBuy={onBuy} onSell={onSell} onAction={onAction} onChoose={onChoose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onAction).toHaveBeenLastCalledWith('Send');
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('keys Scan to the original home entry through Back, Forward and Back', () => {
    const dock = (entryKey: string, focused?: WalletAction, sell?: () => void) => (
      <GlassDesignContext.Provider value={origin}>
        <PasskeyWalletActions entryKey={entryKey} focused={focused} onAction={onAction} onSell={sell} />
      </GlassDesignContext.Provider>
    );
    const first = render(dock('one'));
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
    first.unmount();
    for (const key of ['one', 'other', 'one']) {
      const back = render(dock(key, 'Send'));
      expect(screen.getByRole('button', { name: key === 'one' ? 'Scan' : 'Send' })).toHaveFocus();
      back.unmount();
    }
    // The selection opened from the same entry takes the focus over from Scan.
    const back = render(dock('one', 'Send', onSell));
    fireEvent.click(screen.getByRole('button', { name: 'Send or sell' }));
    back.unmount();
    render(dock('one', 'Send', onSell));
    expect(screen.getByRole('button', { name: 'Send or sell' })).toHaveFocus();
  });
});
