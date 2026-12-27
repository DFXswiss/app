import { act, fireEvent, render, screen, within } from '@testing-library/react';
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
  const onBuy = jest.fn();
  const onSell = jest.fn();
  function home(buy = true, sell = true, busy = false) {
    return (
      <GlassDesignContext.Provider value={origin}>
        <PasskeyWalletActions
          onAction={onAction}
          onBuy={buy ? onBuy : undefined}
          onSell={sell ? onSell : undefined}
          busy={busy}
        />
      </GlassDesignContext.Provider>
    );
  }

  // The rows take no press before the sheet has finished opening.
  function opened() {
    act(() => {
      jest.advanceTimersByTime(430);
    });
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    ['Receive or buy', 'Receive Bitcoin', 'Receive'],
    ['Send or sell', 'Send Bitcoin', 'Send'],
    ['Receive or buy', 'Buy', 'buy'],
    ['Send or sell', 'Sell', 'sell'],
  ])('runs only the chosen %s entry %s once', (name, label, action) => {
    render(home());
    const trigger = screen.getByRole('button', { name });
    origin.current.add('default');
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAccessibleName(name);
    jest.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 16,
      top: 772,
      width: 132,
      height: 52,
    } as DOMRect);
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(origin.current.has('default')).toBe(true);
    opened();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    const last = name === 'Receive or buy' ? /^Buy / : /^Sell /;
    expect(within(dialog).getByRole('button', { name: last })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus();
    expect(dialog.style.getPropertyValue('--choice-width')).toBe('132px');
    expect(dialog.style.getPropertyValue('--choice-height')).toBe('52px');
    expect(dialog.style.getPropertyValue('--choice-x')).toBe('16px');
    expect(dialog.style.getPropertyValue('--choice-y')).toBe('772px');
    expect(dialog.parentElement).toHaveAttribute('data-glass', 'choice-in');
    if (action === 'Send') {
      const contact = screen.getByRole('button', { name: /Send to a contact/ });
      expect(contact).toBeDisabled();
      fireEvent.click(contact);
      expect(screen.getByRole('dialog')).toBe(dialog);
    }
    const option = within(dialog).getByRole('button', { name: new RegExp(`^${label} `) });
    const readBounds = jest.spyOn(dialog, 'getBoundingClientRect');
    fireEvent.click(option);
    fireEvent.click(option);
    expect(readBounds).not.toHaveBeenCalled();
    expect(dialog).toHaveAttribute('inert');
    expect(dialog.parentElement).not.toHaveAttribute('inert');
    expect(dialog.parentElement).toHaveAttribute('aria-hidden', 'true');
    expect(dialog.parentElement).toHaveAttribute('data-glass', 'choice-out');
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      jest.advanceTimersByTime(330);
    });
    expect(onBuy).toHaveBeenCalledTimes(action === 'buy' ? 1 : 0);
    expect(origin.current.has('default')).toBe(action === 'buy' || action === 'sell');
    expect(onSell).toHaveBeenCalledTimes(action === 'sell' ? 1 : 0);
    expect(onAction).toHaveBeenCalledTimes(action === 'Receive' || action === 'Send' ? 1 : 0);
    if (action === 'Receive' || action === 'Send') expect(onAction).toHaveBeenCalledWith(action, true);
    expect(dialog).not.toBeInTheDocument();
  });

  it.each([
    { reduced: false, duration: 430 },
    { reduced: true, duration: 150 },
  ])(
    'keeps the rows inert for $duration ms and traps Tab on Close while opening (reduced motion $reduced)',
    ({ reduced, duration }) => {
      const media = window.matchMedia;
      window.matchMedia = jest.fn().mockReturnValue({ matches: reduced });
      try {
        render(home());
        fireEvent.click(screen.getByRole('button', { name: 'Receive or buy' }));
        const dialog = screen.getByRole('dialog');
        const rows = dialog.querySelector('.passkey-action-choice');
        const close = within(dialog).getByRole('button', { name: 'Close' });
        expect(rows).toHaveAttribute('inert');
        fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
        expect(close).toHaveFocus();
        expect(fireEvent.keyDown(document, { key: 'Tab' })).toBe(false);
        expect(close).toHaveFocus();
        act(() => {
          jest.advanceTimersByTime(duration - 1);
        });
        expect(rows).toHaveAttribute('inert');
        act(() => {
          jest.advanceTimersByTime(1);
        });
        expect(rows).not.toHaveAttribute('inert');
        fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
        expect(within(dialog).getByRole('button', { name: /^Buy / })).toHaveFocus();
      } finally {
        window.matchMedia = media;
      }
    },
  );

  it('releases the pressed rim after 90 ms while the choice stays open', () => {
    render(home());
    const trigger = screen.getByRole('button', { name: 'Receive or buy' });
    fireEvent.click(trigger);
    act(() => {
      jest.advanceTimersByTime(89);
    });
    expect(trigger).toHaveAttribute('data-choice-pressed');
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(trigger).not.toHaveAttribute('data-choice-pressed');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  it('blocks dock taps during exit and gives the next sheet its own closing time and action', () => {
    render(home());
    const receive = screen.getByRole('button', { name: 'Receive or buy' });
    const send = screen.getByRole('button', { name: 'Send or sell' });
    fireEvent.click(receive);
    const dialog = screen.getByRole('dialog');
    opened();
    fireEvent.click(screen.getByRole('button', { name: /^Buy / }));
    fireEvent.click(send);
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
    fireEvent.click(receive);
    expect(send).toHaveAttribute('aria-expanded', 'false');
    expect(receive).toHaveAttribute('aria-expanded', 'true');
    expect(onAction).not.toHaveBeenCalled();
    expect(dialog.parentElement).toHaveAttribute('data-glass', 'choice-out');
    act(() => {
      jest.advanceTimersByTime(329);
    });
    expect(onBuy).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(onBuy).toHaveBeenCalledTimes(1);
    fireEvent.click(send);
    expect(screen.getByRole('dialog', { name: 'Send' })).toHaveFocus();
    opened();
    fireEvent.click(screen.getByRole('button', { name: /^Sell / }));
    act(() => {
      jest.advanceTimersByTime(330);
    });
    expect(onSell).toHaveBeenCalledTimes(1);
    expect(onBuy).toHaveBeenCalledTimes(1);
  });

  it.each(['Escape', 'Close', 'backdrop'])('returns focus on %s and uses the short fade with reduced motion', (how) => {
    const media = window.matchMedia;
    window.matchMedia = jest.fn().mockReturnValue({ matches: true });
    try {
      render(home());
      const trigger = screen.getByRole('button', { name: 'Receive or buy' });
      fireEvent.click(trigger);
      const veil = screen.getByRole('dialog').parentElement as HTMLElement;
      expect(veil.querySelector('.passkey-action-choice')).toHaveAttribute('inert');
      if (how === 'Escape') fireEvent.keyDown(document, { key: 'Escape' });
      if (how === 'Close') fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      if (how === 'backdrop') expect(fireEvent.mouseDown(veil)).toBe(false);
      expect(veil).toHaveAttribute('data-glass', 'choice-out');
      expect(trigger).toHaveFocus();
      act(() => {
        jest.advanceTimersByTime(149);
      });
      expect(veil).toBeInTheDocument();
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(veil).not.toBeInTheDocument();
      expect(onAction).not.toHaveBeenCalled();
      expect(onBuy).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = media;
    }
  });

  it('drops the sheet and cancels pending choices when the option goes away or the desk becomes busy', () => {
    const view = render(home());
    fireEvent.click(screen.getByRole('button', { name: 'Send or sell' }));
    opened();
    fireEvent.click(screen.getByRole('button', { name: /Sell To your bank account/ }));
    view.rerender(home(true, false));
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).not.toHaveAttribute('aria-haspopup');
    fireEvent.click(send);
    expect(onAction).toHaveBeenCalledWith('Send');
    fireEvent.click(screen.getByRole('button', { name: 'Receive or buy' }));
    view.rerender(home(true, false, true));
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(onSell).not.toHaveBeenCalled();
  });

  it('keeps a direct Receive independent of Sell and ignores bank options in the plain layout', () => {
    const view = render(home(false, true));
    const receive = screen.getByRole('button', { name: 'Receive' });
    expect(receive).not.toHaveAttribute('aria-haspopup');
    fireEvent.click(receive);
    expect(onAction).toHaveBeenCalledWith('Receive');
    fireEvent.click(screen.getByRole('button', { name: 'Send or sell' }));
    view.rerender(<PasskeyWalletActions onBuy={onBuy} onSell={onSell} onAction={onAction} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onAction).toHaveBeenLastCalledWith('Send');
    expect(onSell).not.toHaveBeenCalled();
  });

  it('cancels the pending decision when the locked wallet unmounts', () => {
    const view = render(home());
    fireEvent.click(screen.getByRole('button', { name: 'Receive or buy' }));
    opened();
    fireEvent.click(screen.getByRole('button', { name: /^Buy / }));
    view.unmount();
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(onBuy).not.toHaveBeenCalled();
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
    const back = render(dock('one', 'Send', onSell));
    fireEvent.click(screen.getByRole('button', { name: 'Send or sell' }));
    expect(screen.getByRole('dialog')).toBeVisible();
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onAction).toHaveBeenCalledTimes(1);
    back.unmount();
    render(dock('one', 'Send'));
    expect(screen.getByRole('button', { name: 'Scan' })).toHaveFocus();
  });
});
