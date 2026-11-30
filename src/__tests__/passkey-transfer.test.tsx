const mockCopy = jest.fn();
let mockIsCopying = false;

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../hooks/clipboard.hook', () => ({
  useClipboard: () => ({ copy: mockCopy, isCopying: mockIsCopying }),
}));
jest.mock(
  '@dfx.swiss/wallet',
  () => ({
    RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  }),
  { virtual: true },
);
jest.mock('../components/payment/qr-code', () => ({
  QrBasic: ({ data }: { data: string }) => <div data-testid="qr">{data}</div>,
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { KeyRing } from '@dfx.swiss/wallet';
import {
  PasskeyReceivePanel,
  PasskeySendPanel,
  SEND_AMOUNT_FONT_SIZE,
  SEND_MAX_HOLD_MS,
  receiveAddress,
  type SendFees,
  type SendInput,
  type SendPayment,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';

const FEES: SendFees = { rates: { fast: 9, normal: 4, slow: 1 } };
const INPUT: SendInput = { destination: 'bcrt1qdest', amount: '15000', feeRate: 'normal' };
const REVIEW: SendReview = { destination: 'bcrt1qdest', amount: 15000, fee: 141, feeRate: 4, change: 84859 };

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderSend(
  send: SendPayment,
  loadFees: () => Promise<SendFees> = async () => FEES,
  onDone: (() => void) | null = jest.fn(),
  addressBook?: Parameters<typeof PasskeySendPanel>[0]['addressBook'],
) {
  const view = render(
    <PasskeySendPanel loadFees={loadFees} send={send} onDone={onDone ?? undefined} addressBook={addressBook} />,
  );
  await act(async () => undefined);
  return { ...view, onDone };
}

function enterAmount(destination: string, amount: string): void {
  fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
  const dialog = screen.getByRole('dialog', { name: 'Enter recipient' });
  fireEvent.change(within(dialog).getByLabelText('Address or payment request'), { target: { value: destination } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
  fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: amount } });
}

describe('receiveAddress', () => {
  it('derives each family from the ring and caps the Bitcoin receive index', () => {
    const keys = {
      evm: () => ({ address: '0xevm' }),
      sparkIdentity: () => ({ address: 'spark1x' }),
      bitcoinAddress: (_account: number, index: number) => ({ address: `bcrt1q${index}` }),
    } as unknown as KeyRing;
    expect(receiveAddress(keys, 'evm')).toBe('0xevm');
    expect(receiveAddress(keys, 'spark')).toBe('spark1x');
    expect(receiveAddress(keys, 'bitcoin')).toBe('bcrt1q0');
    expect(receiveAddress(keys, 'bitcoin', 4)).toBe('bcrt1q4');
    expect(receiveAddress(keys, 'bitcoin', 50)).toBe('bcrt1q49');
  });
});

describe('PasskeyReceivePanel', () => {
  const previousShare = Object.getOwnPropertyDescriptor(navigator, 'share');

  afterEach(() => {
    mockCopy.mockClear();
    mockIsCopying = false;
    if (previousShare) Object.defineProperty(navigator, 'share', previousShare);
    else Reflect.deleteProperty(navigator, 'share');
  });

  it('opens the only family immediately, groups the full address and lets the user copy it', () => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    const address = 'bcrt1qreceive123';
    const view = render(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin Regtest"
        readReceive={() => address}
        onReceiveError={jest.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Bitcoin Regtest' })).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', address);
    expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('bcrt1qreceive123');
    expect(screen.getByTestId('qr')).toHaveTextContent(address);
    const copy = screen.getByRole('button', { name: 'Copy' });
    expect(copy.parentElement).toHaveClass('grid-cols-1');
    fireEvent.click(copy);
    expect(mockCopy).toHaveBeenCalledWith(address);
    mockIsCopying = true;
    view.rerender(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin Regtest"
        readReceive={() => address}
        onReceiveError={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('derives the open Bitcoin family again when its receive index changes', () => {
    let receiveIndex = 1;
    const readReceive = jest.fn(() => `bcrt1qreceive${receiveIndex}`);
    const props = {
      families: ['bitcoin' as const],
      bitcoinLabel: 'Bitcoin Regtest',
      readReceive,
      onReceiveError: jest.fn(),
    };
    const view = render(<PasskeyReceivePanel {...props} receiveIndex={receiveIndex} />);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1qreceive1');

    receiveIndex = 2;
    view.rerender(<PasskeyReceivePanel {...props} receiveIndex={receiveIndex} />);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1qreceive2');
    expect(readReceive).toHaveBeenCalledTimes(2);
  });

  it('renders an empty derived address without inventing address groups', () => {
    render(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin"
        readReceive={() => ''}
        onReceiveError={jest.fn()}
      />,
    );
    expect(screen.getByTestId('passkey-receive-address')).toBeEmptyDOMElement();
  });

  it('shares when the browser supports it', async () => {
    const share = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    render(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin"
        readReceive={() => 'bc1qshare'}
        onReceiveError={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ text: 'bc1qshare' }));
    share.mockRejectedValueOnce(new Error('dismissed'));
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => undefined);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('lets the user choose among several families and reports a failed derivation', () => {
    const onReceiveError = jest.fn();
    const readReceive = jest.fn((family: string) => {
      if (family === 'spark') throw new Error('No spark');
      return `${family}-address`;
    });
    render(
      <PasskeyReceivePanel
        families={['evm', 'spark']}
        bitcoinLabel="Bitcoin"
        readReceive={readReceive}
        onReceiveError={onReceiveError}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'evm-address');
    expect(onReceiveError).toHaveBeenLastCalledWith(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
    expect(readReceive).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Spark' }));
    expect(onReceiveError).toHaveBeenLastCalledWith('No spark');
    expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
  });

  it('keeps the active family among several families, then clears it when removed', () => {
    const props = {
      bitcoinLabel: 'Bitcoin',
      readReceive: (family: string) => `${family}-address`,
      onReceiveError: jest.fn(),
    };
    const view = render(<PasskeyReceivePanel {...props} families={['evm']} />);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'evm-address');

    view.rerender(<PasskeyReceivePanel {...props} families={['evm', 'bitcoin']} />);

    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'evm-address');
    expect(screen.getByTestId('passkey-receive-qr')).toBeInTheDocument();

    view.rerender(<PasskeyReceivePanel {...props} families={['bitcoin', 'spark']} />);

    expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-receive-qr')).not.toBeInTheDocument();
  });
});

describe('PasskeySendPanel', () => {
  it('opens the camera entry and uses an accessible manual-recipient sheet', async () => {
    await renderSend(jest.fn());
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(
      expect.arrayContaining(['Paste', 'Enter']),
    );
    expect(screen.queryByText('Address book')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    const dialog = screen.getByRole('dialog', { name: 'Enter recipient' });
    expect(within(dialog).getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    const reopened = screen.getByRole('dialog', { name: 'Enter recipient' });
    fireEvent.change(within(reopened).getByLabelText('Address or payment request'), {
      target: { value: 'bcrt1qdest' },
    });
    fireEvent.click(within(reopened).getByRole('button', { name: 'Continue' }));
    const amount = screen.getByLabelText('Amount (sats)');
    expect(amount).toHaveFocus();
    expect(amount.parentElement).toHaveClass(
      'inline-flex',
      'items-baseline',
      'justify-center',
      'gap-2',
      'max-w-full',
    );
    expect(amount.parentElement).not.toHaveClass('[container-type:inline-size]');
    expect(amount.parentElement?.parentElement).toHaveClass('w-full', '[container-type:inline-size]');
    expect(amount).toHaveClass(
      'min-w-[1ch]',
      'max-w-full',
      '[field-sizing:content]',
      'focus-visible:outline',
      'focus-visible:outline-2',
      'focus-visible:outline-offset-4',
      'focus-visible:outline-dfxBlue-800',
    );
    expect(amount).not.toHaveClass('flex-1');
    expect(amount).toHaveAttribute('size', '1');
    expect(amount.nextElementSibling).toHaveTextContent('sats');
    expect(amount.nextElementSibling).toHaveClass('text-xl');
    expect(amount).toHaveStyle({
      '--chars': '1',
      fontSize: SEND_AMOUNT_FONT_SIZE,
    });
    fireEvent.change(amount, { target: { value: '20999999.99999999' } });
    expect(amount).toHaveAttribute('size', '17');
    expect(amount).toHaveStyle({
      '--chars': '17',
      fontSize: 'clamp(20px, min(14.5cqw, calc((100cqw - 52px) / (var(--chars) * 0.62))), 60px)',
    });
  });

  it('rejects fractional sats before continuing', async () => {
    await renderSend(jest.fn());
    enterAmount('bcrt1qdest', '1.5');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('disables send-max and clears its active hold while wallet-api prepares the payment', async () => {
    const pending = deferred<void>();
    const send: SendPayment = async (_input, confirm) => {
      await pending.promise;
      await confirm(REVIEW);
      return new Promise<{ txid: string }>(() => undefined);
    };
    jest.useFakeTimers();
    try {
      await renderSend(send);
      enterAmount('bcrt1qdest', '15000');
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      expect(jest.getTimerCount()).toBe(1);
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(screen.getByRole('button', { name: 'Preparing the payment…' })).toBeDisabled();
      const hold = screen.getByRole('button', { name: 'Send everything' });
      expect(hold).toBeDisabled();
      expect(hold).toHaveClass('disabled:bg-dfxGray-300', 'disabled:text-dfxGray-700');
      expect(jest.getTimerCount()).toBe(0);
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      expect(screen.getByLabelText('Amount (sats)')).toHaveValue('15000');
      await act(async () => pending.resolve());
      expect(screen.getByTestId('passkey-send-review')).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('activates send-max only after 1200 ms, supports keyboard holding and toggles off', async () => {
    jest.useFakeTimers();
    try {
      await renderSend(jest.fn());
      enterAmount('bcrt1qdest', '15000');
      const hold = screen.getByRole('button', { name: 'Send everything' });

      fireEvent.pointerDown(hold);
      fireEvent.pointerDown(hold);
      act(() => jest.advanceTimersByTime(500));
      fireEvent.pointerUp(hold);
      fireEvent.pointerLeave(hold);
      fireEvent.pointerCancel(hold);
      fireEvent.click(hold);
      expect(screen.getByLabelText('Amount (sats)')).toHaveValue('15000');

      expect(fireEvent.contextMenu(hold)).toBe(false);
      fireEvent.keyDown(hold, { key: 'Enter', repeat: true });
      fireEvent.keyUp(hold, { key: 'Escape' });
      fireEvent.keyDown(hold, { key: ' ', repeat: false });
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.keyUp(hold, { key: ' ' });
      fireEvent.click(screen.getByRole('button', { name: 'Everything spendable' }));
      expect(screen.getByRole('button', { name: 'Everything spendable' })).toBeInTheDocument();
      expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('readonly');
      expect(screen.getByLabelText('Amount (sats)')).not.toBeDisabled();

      fireEvent.keyDown(screen.getByRole('button', { name: 'Everything spendable' }), {
        key: 'Enter',
        repeat: false,
      });
      expect(screen.getByLabelText('Amount (sats)')).toBeEnabled();
      expect(screen.getByLabelText('Amount (sats)')).not.toHaveAttribute('readonly');

      fireEvent.keyDown(screen.getByRole('button', { name: 'Send everything' }), { key: 'Enter', repeat: false });
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.keyUp(screen.getByRole('button', { name: 'Everything spendable' }), { key: 'Enter' });
      expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('readonly');
      expect(screen.getByLabelText('Amount (sats)')).not.toBeDisabled();
      expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('placeholder', 'Everything spendable');

      fireEvent.pointerDown(screen.getByRole('button', { name: 'Everything spendable' }));
      expect(screen.getByLabelText('Amount (sats)')).toBeEnabled();

      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.pointerUp(screen.getByRole('button', { name: 'Everything spendable' }));
      expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('readonly');
      expect(screen.getByLabelText('Amount (sats)')).not.toBeDisabled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('cancels the keyboard hold when the send-max button loses focus', async () => {
    jest.useFakeTimers();
    try {
      await renderSend(jest.fn());
      enterAmount('bcrt1qdest', '15000');
      const hold = screen.getByRole('button', { name: 'Send everything' });
      const amount = screen.getByLabelText('Amount (sats)');

      fireEvent.keyDown(hold, { key: ' ', repeat: false });
      act(() => jest.advanceTimersByTime(500));
      fireEvent.blur(hold);
      fireEvent.keyUp(amount, { key: ' ' });
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));

      expect(screen.getByRole('button', { name: 'Send everything' })).not.toHaveClass('is-done');
      expect(amount).toHaveValue('15000');
      expect(amount).not.toHaveAttribute('readonly');
    } finally {
      jest.useRealTimers();
    }
  });

  it('clears an active hold timer when the amount screen unmounts', async () => {
    jest.useFakeTimers();
    try {
      const view = await renderSend(jest.fn());
      enterAmount('bcrt1qdest', '15000');
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      expect(jest.getTimerCount()).toBe(1);
      view.unmount();
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('uses two entry columns without an address book and three with one', async () => {
    const withoutAddressBook = await renderSend(jest.fn());
    expect(screen.getByRole('button', { name: 'Paste' }).parentElement).toHaveClass('grid-cols-2');
    withoutAddressBook.unmount();

    await renderSend(jest.fn(), undefined, null, { entries: [], save: jest.fn() });
    expect(screen.getByRole('button', { name: 'Paste' }).parentElement).toHaveClass('grid-cols-3');
  });

  it('selects an address-book entry and saves the sent recipient through the supplied source', async () => {
    const save = jest.fn();
    const address = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080';
    await renderSend(
      async (_input, confirm) => {
        await confirm({ ...REVIEW, destination: address });
        return { txid: 'book-tx' };
      },
      undefined,
      null,
      { entries: [{ name: 'Anna', address }], save },
    );
    const addressBookButton = screen.getByRole('button', { name: 'Address book' });
    fireEvent.click(addressBookButton);
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Address book' })).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Address book' })).not.toBeInTheDocument();
    expect(addressBookButton).toHaveFocus();
    fireEvent.click(addressBookButton);
    const dialog = screen.getByRole('dialog', { name: 'Address book' });
    fireEvent.click(within(dialog).getByRole('button', { name: /Anna/ }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('button', { name: 'Save address to address book' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save address to address book' }));
    expect(save).toHaveBeenCalledWith(address);
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Done' }))).not.toThrow();
  });

  it('reviews the verified summary, re-prepares on speed change and sends only after confirmation', async () => {
    const secondPrepare = deferred<void>();
    const finished = deferred<{ txid: string }>();
    const decisions: boolean[] = [];
    let staleConfirm: Parameters<SendPayment>[1] | undefined;
    const send = jest
      .fn<ReturnType<SendPayment>, Parameters<SendPayment>>()
      .mockImplementationOnce(async (_input, confirm) => {
        staleConfirm = confirm;
        decisions.push(await confirm(REVIEW));
        throw new Error('superseded');
      })
      .mockImplementationOnce(async (input, confirm) => {
        await secondPrepare.promise;
        decisions.push(await confirm({ ...REVIEW, feeRate: FEES.rates[input.feeRate] }));
        return finished.promise;
      });
    await renderSend(send);
    enterAmount('  bcrt1qdest  ', '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    expect(screen.getByRole('heading', { level: 2, name: 'Check the payment' })).toHaveFocus();
    expect(send).toHaveBeenNthCalledWith(
      1,
      { destination: 'bcrt1qdest', amount: '15000', feeRate: 'normal' },
      expect.any(Function),
    );
    expect(screen.getByTestId('passkey-send-review')).toHaveTextContent('0.00015 BTC');
    fireEvent.click(screen.getByRole('button', { name: /Normal/ }));
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Fast/ }));
    if (!staleConfirm) throw new Error('Missing first confirmation callback');
    await expect(staleConfirm(REVIEW)).resolves.toBe(false);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.getByRole('group', { name: 'Speed' })).toBeDisabled();
    await act(async () => secondPrepare.resolve());
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenNthCalledWith(
      2,
      { destination: 'bcrt1qdest', amount: '15000', feeRate: 'fast' },
      expect.any(Function),
    );
    expect(decisions[0]).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(decisions[1]).toBe(true));
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    await act(async () => finished.resolve({ txid: 'abc123' }));
    expect(screen.getByRole('status')).toHaveTextContent('Sent');
    expect(screen.getByRole('heading', { level: 2, name: 'Sent' })).toHaveFocus();
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('abc123');
  });

  it('restores a confirmed payment while it submits and after it succeeds or fails', async () => {
    const fastInput: SendInput = { ...INPUT, feeRate: 'fast' };
    const pending = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'submitting', input: fastInput, review: REVIEW }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    expect(screen.getByTestId('passkey-send-review')).toHaveTextContent(REVIEW.destination);
    expect(screen.getByRole('button', { name: /Fast/ })).toHaveAttribute('aria-pressed', 'true');
    pending.unmount();

    const done = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'done', input: INPUT, review: REVIEW, result: { txid: 'restored-tx' } }}
      />,
    );
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('restored-tx');
    done.unmount();

    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'failed', input: INPUT, review: REVIEW, error: 'Broadcast failed' }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Broadcast failed');
    expect(screen.getByText(REVIEW.destination)).toBeInTheDocument();
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue(String(REVIEW.amount));
  });

  it('retries a restored failed send-everything payment with max', async () => {
    const send = jest.fn(() => new Promise<never>(() => undefined));
    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        progress={{
          status: 'failed',
          input: { ...INPUT, amount: 'max', feeRate: 'slow' },
          review: REVIEW,
          error: 'Broadcast failed',
        }}
      />,
    );
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('');
    expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('readonly');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(send).toHaveBeenCalledWith(
      { destination: INPUT.destination, amount: 'max', feeRate: 'slow' },
      expect.any(Function),
    );
  });

  it('updates the mounted submitting panel when the payment succeeds', async () => {
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();

    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'done', input: INPUT, review: REVIEW, result: { txid: 'completed-tx' } }}
      />,
    );

    expect(await screen.findByRole('status')).toHaveTextContent('Sent');
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('completed-tx');
  });

  it('updates the mounted submitting send-everything panel when the payment succeeds', async () => {
    const maxInput: SendInput = { ...INPUT, amount: 'max', feeRate: 'fast' };
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );

    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'done', input: maxInput, review: REVIEW, result: { txid: 'completed-max-tx' } }}
      />,
    );

    expect(await screen.findByRole('status')).toHaveTextContent('Sent');
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('completed-max-tx');
  });

  it('restores send-everything and its fee when the mounted payment fails, then retries both', async () => {
    const maxInput: SendInput = { ...INPUT, amount: 'max', feeRate: 'fast' };
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>((_input, confirm) => {
      void confirm({ ...REVIEW, feeRate: FEES.rates.fast });
      return new Promise<never>(() => undefined);
    });
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );

    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        progress={{ status: 'failed', input: maxInput, review: REVIEW, error: 'Broadcast failed' }}
      />,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Broadcast failed');
    expect(screen.getByRole('button', { name: 'Everything spendable' })).toBeInTheDocument();
    expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('readonly');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(send).toHaveBeenCalledWith(maxInput, expect.any(Function));
    expect(await screen.findByTestId('passkey-send-review')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fast/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('updates the mounted submitting panel when the payment fails without replacing later input', async () => {
    const failedProgress = { status: 'failed' as const, input: INPUT, review: REVIEW, error: 'Broadcast failed' };
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();

    view.rerender(<PasskeySendPanel loadFees={async () => FEES} send={jest.fn()} progress={failedProgress} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Broadcast failed');
    const amount = screen.getByLabelText('Amount (sats)');
    expect(amount).toHaveValue(INPUT.amount);
    fireEvent.change(amount, { target: { value: '42' } });
    view.rerender(<PasskeySendPanel loadFees={async () => FEES} send={jest.fn()} progress={{ ...failedProgress }} />);
    expect(amount).toHaveValue('42');
  });

  it('shows the complete verified destination on the review screen', async () => {
    const destination = 'bcrt1qstart-review-middle-marker-that-must-stay-visible-end';
    const send: SendPayment = async (_input, confirm) => {
      void confirm({ ...REVIEW, destination });
      return new Promise<{ txid: string }>(() => undefined);
    };
    await renderSend(send);
    enterAmount(destination, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const shownDestination = await screen.findByText(destination);
    expect(shownDestination).toHaveClass('break-all', 'font-mono');
    expect(shownDestination).toHaveTextContent('review-middle-marker');
  });

  it('keeps send-max when a fee change re-prepares the payment', async () => {
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (_input, confirm) => {
      const accepted = await confirm(REVIEW);
      if (!accepted) throw new Error('superseded');
      return new Promise<{ txid: string }>(() => undefined);
    });
    await renderSend(send);
    enterAmount('bcrt1qdest', '15000');
    jest.useFakeTimers();
    try {
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.pointerUp(screen.getByRole('button', { name: 'Everything spendable' }));
    } finally {
      jest.useRealTimers();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    expect(send).toHaveBeenNthCalledWith(
      1,
      { destination: 'bcrt1qdest', amount: 'max', feeRate: 'normal' },
      expect.any(Function),
    );

    fireEvent.click(screen.getByRole('button', { name: /Fast/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenNthCalledWith(
      2,
      { destination: 'bcrt1qdest', amount: 'max', feeRate: 'fast' },
      expect.any(Function),
    );
  });

  it('cancels review without signing and ignores its late result', async () => {
    let release: (value: { txid: string }) => void = () => undefined;
    const send: SendPayment = async (_input, confirm) => {
      void confirm(REVIEW);
      return new Promise((resolve) => (release = resolve));
    };
    await renderSend(send);
    enterAmount('bcrt1qdest', '100');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveFocus();
    await act(async () => release({ txid: 'late' }));
    expect(screen.queryByTestId('passkey-send-done')).not.toBeInTheDocument();
  });

  it('returns focus to the readonly send-max amount after cancellation and preparation failure', async () => {
    const waiting: SendPayment = async (_input, confirm) => {
      await confirm(REVIEW);
      return new Promise<{ txid: string }>(() => undefined);
    };
    const first = await renderSend(waiting);
    enterAmount('bcrt1qdest', '15000');
    jest.useFakeTimers();
    try {
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.pointerUp(screen.getByRole('button', { name: 'Everything spendable' }));
    } finally {
      jest.useRealTimers();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const cancelledAmount = screen.getByLabelText('Amount (sats)');
    expect(cancelledAmount).toHaveFocus();
    expect(cancelledAmount).toHaveAttribute('readonly');
    expect(cancelledAmount).not.toBeDisabled();
    first.unmount();

    await renderSend(async () => {
      throw new Error('Insufficient funds');
    });
    enterAmount('bcrt1qdest', '15000');
    jest.useFakeTimers();
    try {
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.pointerUp(screen.getByRole('button', { name: 'Everything spendable' }));
    } finally {
      jest.useRealTimers();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Insufficient funds');
    const failedAmount = screen.getByLabelText('Amount (sats)');
    expect(failedAmount).toHaveFocus();
    expect(failedAmount).toHaveAttribute('readonly');
    expect(failedAmount).not.toBeDisabled();
  });

  it('shows wallet-api and fee-estimate failures on the amount screen', async () => {
    await renderSend(async () => {
      throw new Error('Insufficient funds');
    }, () => Promise.reject(new Error('503')));
    enterAmount('bcrt1qdest', '100');
    expect(screen.getByText('Fee estimates are not available.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Insufficient funds');
    expect(screen.getByLabelText('Amount (sats)')).toHaveFocus();
  });

  it('shows an already-submitted result and calls onDone from Done', async () => {
    const onDone = jest.fn();
    await renderSend(async (_input, confirm) => {
      await confirm(REVIEW);
      return { txid: 'abc', alreadySubmitted: true };
    }, undefined, onDone);
    enterAmount('bcrt1qdest', '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('This payment was already submitted.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save address to address book' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('declines an open review and drops fee results on unmount', async () => {
    const accepted = deferred<boolean>();
    const fees = deferred<SendFees>();
    const send: SendPayment = async (_input, confirm) => {
      accepted.resolve(await confirm(REVIEW));
      return { txid: 'never' };
    };
    const view = await renderSend(send, () => fees.promise);
    enterAmount('bcrt1qdest', '100');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    view.unmount();
    await act(async () => fees.resolve(FEES));
    await expect(accepted.promise).resolves.toBe(false);
    expect(screen.queryByText('Fee estimates are not available.')).not.toBeInTheDocument();

    const failedFees = deferred<SendFees>();
    const second = await renderSend(jest.fn(), () => failedFees.promise);
    second.unmount();
    await act(async () => failedFees.reject(new Error('offline')));
    expect(screen.queryByText('Fee estimates are not available.')).not.toBeInTheDocument();
  });

  it('rejects a confirmation callback that arrives after unmounting during preparation', async () => {
    let confirmAfterUnmount: Parameters<SendPayment>[1] | undefined;
    const send: SendPayment = async (_input, confirm) => {
      confirmAfterUnmount = confirm;
      return new Promise<{ txid: string }>(() => undefined);
    };
    const view = await renderSend(send);
    enterAmount('bcrt1qdest', '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    if (!confirmAfterUnmount) throw new Error('Missing confirmation callback');
    view.unmount();
    await expect(confirmAfterUnmount(REVIEW)).resolves.toBe(false);
  });
});
