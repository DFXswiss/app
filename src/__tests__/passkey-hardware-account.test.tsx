// The view of one hardware wallet account: what wallet-api answers for it, and only the actions the page offers.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ locale: 'en', translate: (_namespace: string, text: string) => text }),
}));
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

import type { WalletBitcoinAccount } from '@dfx.swiss/core';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import PasskeyHardwareAccount, { CONFIRM_WITH_BITBOX } from '../components/home/wallet/passkey-hardware-account';
import { RECEIVE_ADDRESS_CAP, type HardwareWalletEntry } from '../components/home/wallet/passkey-hardware-api';

const WALLET = { id: 'w1', syncState: 'synced' } as HardwareWalletEntry;
const TXID = 'ab'.repeat(32);
const ACCOUNT = {
  balance: { confirmed: 150_000, unconfirmed: 50_000, total: 200_000 },
  history: [
    { txid: TXID, confirmed: true, time: 1_700_000_000, netAmount: 200_000, direction: 'incoming' },
    { txid: 'cd'.repeat(32), confirmed: false, netAmount: -1_000, direction: 'outgoing' },
  ],
  historyComplete: true,
} as unknown as WalletBitcoinAccount;

function show(patch: Partial<ComponentProps<typeof PasskeyHardwareAccount>> = {}) {
  const props = { onReceive: jest.fn(), onRemove: jest.fn() };
  const view = render(
    <PasskeyHardwareAccount wallet={WALLET} view={{ account: ACCOUNT }} busy={false} {...props} {...patch} />,
  );
  return { ...view, ...props };
}

const buttons = () => screen.getAllByRole('button').map((button) => button.textContent);

describe('the view of a hardware wallet account', () => {
  it('shows the balance and the history wallet-api answers, with no page behind a payment', () => {
    show();
    expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.002');
    expect(screen.getByTestId('hardware-balance-confirmed')).toHaveTextContent('0.0015');
    expect(screen.getByTestId('hardware-balance-unconfirmed')).toHaveTextContent('0.0005');
    expect(screen.getByText('Up to date')).toBeInTheDocument();
    expect(screen.getByText('Unconfirmed', { selector: 'dt' })).toBeInTheDocument();
    expect(buttons()).toEqual(['Receive', 'Remove wallet']);
  });

  it('says that an account still loads, and that its first answer is on its way', () => {
    show({ wallet: { ...WALLET, syncState: 'syncing' }, view: {} });
    expect(screen.getByText('Still loading this account')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(screen.queryByTestId('hardware-balance')).not.toBeInTheDocument();
  });

  it('names no balance for an account with too many addresses, and says so', () => {
    show({ view: { capped: true } });
    expect(screen.getByRole('status')).toHaveTextContent(RECEIVE_ADDRESS_CAP);
    expect(screen.queryByTestId('hardware-balance')).not.toBeInTheDocument();
  });

  it('keeps the balance it had beside the reason of a failed reload', () => {
    show({ view: { account: { ...ACCOUNT, outgoing: [], unresolvedPayment: null }, error: 'not reachable' } });
    expect(screen.getByRole('alert')).toHaveTextContent('not reachable');
    expect(screen.getByTestId('hardware-balance')).toBeInTheDocument();
  });

  it('shows a payment that is on its way once, with the state wallet-api names', () => {
    const queued = { txid: 'ef'.repeat(32), status: 'queued', amount: 15_000, fee: 141 };
    // The chain lists it already: its row takes the state, no second one shows.
    const seen = { ...queued, txid: 'cd'.repeat(32), status: 'broadcast' };
    show({ view: { account: { ...ACCOUNT, outgoing: [queued, seen], unresolvedPayment: queued } as never } });
    expect(screen.getAllByText('Sent Bitcoin')).toHaveLength(2);
  });

  it('never shows the queued payment of another wallet of the account, and keeps its own', () => {
    // wallet-api names the oldest queued payment of the whole account in the view of every wallet.
    const other = { txid: 'aa'.repeat(32), status: 'queued', amount: 25_000, fee: 141 };
    const { unmount } = show({ view: { account: { ...ACCOUNT, outgoing: [], unresolvedPayment: other } as never } });
    expect(screen.getAllByText('Sent Bitcoin')).toHaveLength(1);
    expect(screen.queryByText(/0\.00025/)).not.toBeInTheDocument();
    unmount();

    // Its own queued payment is among `outgoing`, also while the older one of the other wallet is the unresolved one.
    const own = { ...other, txid: 'ef'.repeat(32), amount: 15_000 };
    show({ view: { account: { ...ACCOUNT, outgoing: [own], unresolvedPayment: other } as never } });
    expect(screen.getAllByText('Sent Bitcoin')).toHaveLength(2);
    expect(screen.getByText(/0\.00015 BTC/)).toBeInTheDocument();
    expect(screen.getByText('Being sent')).toBeInTheDocument();
    expect(screen.queryByText(/0\.00025/)).not.toBeInTheDocument();
  });

  it('never shows a payment that was only prepared, whichever session prepared it, and keeps the sent ones', () => {
    // As wallet-api answers it (preparedView): the txid of the unsigned transaction, no history id, live until expiresAt.
    const prepared = {
      txid: 'aa'.repeat(32),
      prepareId: 'p1',
      status: 'prepared',
      amount: 25_000,
      fee: 141,
      destination: 'bc1qrecipient',
      createdAt: '2026-12-31T12:00:00.000Z',
      expiresAt: '2026-12-31T12:10:00.000Z',
      broadcastAt: null,
      attempts: 0,
      replacesTxid: null,
      cancellable: false,
      cancellation: null,
    };
    const account = { ...ACCOUNT, outgoing: [prepared], unresolvedPayment: null };
    const { unmount } = show({ view: { account: account as never } });
    // The one payment of the history of ACCOUNT, and nothing of the prepared one.
    expect(screen.getAllByText('Sent Bitcoin')).toHaveLength(1);
    expect(screen.queryByText(/0\.00025/)).not.toBeInTheDocument();
    expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.002');
    unmount();

    const queued = { ...prepared, txid: 'ef'.repeat(32), prepareId: 'p2', status: 'queued', amount: 15_000 };
    show({ view: { account: { ...account, outgoing: [prepared, queued], unresolvedPayment: queued } as never } });
    expect(screen.getAllByText('Sent Bitcoin')).toHaveLength(2);
    expect(screen.getByText(/0\.00015 BTC/)).toBeInTheDocument();
    expect(screen.queryByText(/0\.00025/)).not.toBeInTheDocument();
  });

  it('offers to confirm and to send only where the page does', () => {
    const onSend = jest.fn();
    const onConfirm = jest.fn();
    const { onReceive, onRemove } = show({ onSend, onConfirm });
    expect(buttons()).toEqual([CONFIRM_WITH_BITBOX, 'Receive', 'Send', 'Remove wallet']);
    for (const name of [CONFIRM_WITH_BITBOX, 'Receive', 'Send', 'Remove wallet'])
      fireEvent.click(screen.getByRole('button', { name }));
    for (const call of [onConfirm, onReceive, onSend, onRemove]) expect(call).toHaveBeenCalledTimes(1);
  });

  it('holds every action while the page works', () => {
    show({ busy: true, onSend: jest.fn(), onConfirm: jest.fn() });
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
  });
});
