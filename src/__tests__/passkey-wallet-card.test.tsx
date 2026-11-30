import { fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyWalletCard, { TEST_VALUE_HINT } from '../components/home/wallet/passkey-wallet-card';
import PasskeyWalletActions from '../components/home/wallet/passkey-wallet-actions';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
    locale: 'en-US',
  }),
}));

it('renders the total, the test-value hint and the wallet toggles without a currency switch', () => {
  const onExpandedChange = jest.fn();
  const onSettings = jest.fn();
  const onHome = jest.fn();
  const props = { currency: 'CHF' as const, expanded: false, onExpandedChange, onSettings, onHome };
  const view = render(<PasskeyWalletCard {...props} testValue />);
  expect(screen.getByText('Not available yet')).toBeVisible();
  // Without a total there is nothing to call a test value.
  expect(screen.queryByTestId('passkey-test-value')).not.toBeInTheDocument();
  expect(view.container.querySelector('.animate-pulse')).toBeNull();
  // The currency is chosen in the wallet settings, not on the card.
  expect(screen.queryByRole('group', { name: 'Currency' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'EUR' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  fireEvent.click(screen.getByRole('button', { name: 'Total balance Not available yet' }));
  fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
  expect(onSettings).toHaveBeenCalledTimes(1);
  expect(onExpandedChange).toHaveBeenCalledTimes(2);
  expect(onExpandedChange).toHaveBeenCalledWith(true);

  view.rerender(<PasskeyWalletCard {...props} currency="EUR" expanded total={99.25} />);
  expect(screen.getByText('€')).toBeInTheDocument();
  expect(screen.getByText('99')).toBeInTheDocument();
  expect(screen.getByText('.25')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Total balance.*99.*\.25/ })).toBeInTheDocument();
  expect(screen.queryByTestId('passkey-test-value')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Hide wallet' }));
  expect(onExpandedChange).toHaveBeenLastCalledWith(false);

  view.rerender(<PasskeyWalletCard {...props} currency="USD" total={1234.5} testValue />);
  expect(screen.getByText('$')).toBeInTheDocument();
  expect(screen.getByText('1,234')).toBeInTheDocument();
  expect(screen.getByText('.50')).toBeInTheDocument();
  expect(screen.getByTestId('passkey-test-value')).toHaveTextContent(TEST_VALUE_HINT);

  view.rerender(<PasskeyWalletCard {...props} total={0} />);
  expect(screen.getByText('CHF')).toBeInTheDocument();
  expect(screen.getByText('0')).toBeInTheDocument();
  expect(screen.getByText('.00')).toBeInTheDocument();
});

it('renders the chart it is given under the total, inside the card', () => {
  render(
    <PasskeyWalletCard
      currency="CHF"
      total={12}
      expanded={false}
      chart={<div data-testid="chart-slot" />}
      onExpandedChange={jest.fn()}
      onSettings={jest.fn()}
      onHome={jest.fn()}
    />,
  );
  const total = screen.getByRole('button', { name: /^Total balance/ });
  expect(screen.getByRole('banner')).toContainElement(screen.getByTestId('chart-slot'));
  expect(total.compareDocumentPosition(screen.getByTestId('chart-slot'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it('navigates home only on an unmodified left click', () => {
  const onHome = jest.fn();
  render(
    <PasskeyWalletCard
      currency="CHF"
      expanded={false}
      onExpandedChange={jest.fn()}
      onSettings={jest.fn()}
      onHome={onHome}
    />,
  );
  const link = screen.getByRole('link', { name: 'DFX home' });
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  fireEvent(link, click);
  expect(click.defaultPrevented).toBe(true);
  expect(onHome).toHaveBeenCalledTimes(1);
  for (const options of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ...options });
    fireEvent(link, modified);
    expect(modified.defaultPrevented).toBe(false);
  }
  expect(onHome).toHaveBeenCalledTimes(1);
});

it('blocks an unmodified home click while busy but preserves modified clicks', () => {
  const onHome = jest.fn();
  render(
    <PasskeyWalletCard
      currency="CHF"
      expanded={false}
      onExpandedChange={jest.fn()}
      onSettings={jest.fn()}
      onHome={onHome}
      busy
    />,
  );
  const link = screen.getByRole('link', { name: 'DFX home' });
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  fireEvent(link, click);
  expect(click.defaultPrevented).toBe(true);
  expect(onHome).not.toHaveBeenCalled();
  for (const options of [{ metaKey: true }, { ctrlKey: true }, { button: 1 }]) {
    const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ...options });
    fireEvent(link, modified);
    expect(modified.defaultPrevented).toBe(false);
  }
  expect(onHome).not.toHaveBeenCalled();
});

it('offers exactly Receive and Send and disables both while busy', () => {
  const onAction = jest.fn();
  const view = render(<PasskeyWalletActions onAction={onAction} />);
  const actions = within(screen.getByRole('navigation', { name: 'Actions' })).getAllByRole('button');
  expect(actions.map((action) => action.textContent)).toEqual(['Receive', 'Send']);
  expect(screen.getByRole('navigation', { name: 'Actions' })).toHaveClass('justify-items-center');
  for (const name of ['Receive', 'Send']) {
    const action = screen.getByRole('button', { name });
    expect(action).toHaveClass('w-fit');
    expect(action).toBeEnabled();
    expect(action).not.toHaveFocus();
    // Each action opens a page now, not a dialog.
    expect(action).not.toHaveAttribute('aria-haspopup');
    expect(action.querySelector('svg rect')).not.toBeInTheDocument();
    fireEvent.click(action);
    expect(onAction).toHaveBeenCalledWith(name);
  }
  view.rerender(<PasskeyWalletActions busy onAction={onAction} />);
  for (const name of ['Receive', 'Send']) {
    expect(screen.getByRole('button', { name })).toBeDisabled();
  }
});

it('focuses the action whose page the user came back from', () => {
  const first = render(<PasskeyWalletActions focused="Send" onAction={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'Send' })).toHaveFocus();
  first.unmount();

  render(<PasskeyWalletActions focused="Receive" onAction={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'Receive' })).toHaveFocus();
});
