// Every copy control of the passkey wallet confirms the copy visibly and for screen readers, and says so when the
// clipboard refused it (DFXswiss/app#2111). Before, the transaction ID on "Payment sent" gave no visible feedback at all
// and the receive address only a "Copied" of half a second; neither said when the copy failed.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  CopyButton: ({ onCopy }: { onCopy: () => void }) => (
    <button type="button" onClick={onCopy}>
      Copy
    </button>
  ),
}));
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => undefined }));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));
jest.mock('react-qr-code', () => ({ __esModule: true, default: () => <svg data-testid="qr" /> }));

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import {
  ADDRESS_COPIED,
  COPY_FAILED,
  COPY_FEEDBACK_MS,
  COPY_REFUSED_TILE,
  TXID_COPIED,
  useCopyFeedback,
  writeClipboard,
} from '../components/home/wallet/passkey-copy';
import {
  PasskeyReceivePanel,
  PasskeySendPanel,
  type SendFees,
  type SendInput,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';

const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const TXID = '7cb00036c1'.padEnd(64, 'a');
const FEES: SendFees = { rates: { fast: 4, normal: 1, slow: 1 } };
const INPUT: SendInput = { destination: ADDR, amount: '10000', feeRate: 'normal' };
const REVIEW: SendReview = { destination: ADDR, amount: 10000, fee: 141, feeRate: 1, change: 0 };

const writeText = jest.fn<Promise<void>, [string]>();
function clipboard(value: unknown): void {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
}
// The copy by selection (document.execCommand), which jsdom does not have: false unless a test says otherwise.
const execCommand = jest.fn<boolean, [string]>();
Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });

beforeEach(() => {
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
  execCommand.mockReset();
  execCommand.mockReturnValue(false);
  clipboard({ writeText });
});
afterEach(() => {
  // The timer spies first: restored after useRealTimers they would put the fake timers back.
  jest.restoreAllMocks();
  jest.useRealTimers();
});

// Counts the feedback timers useCopyFeedback started and has not cleared yet. React and Testing Library start timers
// of their own under fake timers, so jest.getTimerCount() counts more than the hook's; only the hook waits
// COPY_FEEDBACK_MS. Call it after jest.useFakeTimers(), so the spies wrap the fake timers.
function spyFeedbackTimers(): () => number {
  const set = jest.spyOn(global, 'setTimeout');
  const clear = jest.spyOn(global, 'clearTimeout');
  return () =>
    set.mock.calls.filter(([, ms], index) => {
      if (ms !== COPY_FEEDBACK_MS) return false;
      const id: unknown = set.mock.results[index]?.value;
      return !clear.mock.calls.some(([cleared]) => cleared === id);
    }).length;
}

describe('writeClipboard', () => {
  it('answers whether the text is on the clipboard', async () => {
    await expect(writeClipboard('x')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('x');
    expect(execCommand).not.toHaveBeenCalled();
    writeText.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    await expect(writeClipboard('x')).resolves.toBe(false);
    clipboard(undefined);
    await expect(writeClipboard('x')).resolves.toBe(false);
    execCommand.mockImplementation(() => {
      throw new Error('no copy');
    });
    await expect(writeClipboard('x')).resolves.toBe(false);
  });

  it('copies by selection where the clipboard is missing or refused, and leaves no field behind', async () => {
    execCommand.mockReturnValue(true);
    writeText.mockRejectedValueOnce(new Error('denied'));
    await expect(writeClipboard('x')).resolves.toBe(true);
    clipboard(undefined);
    await expect(writeClipboard('y')).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledTimes(2);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('writes at once, inside the tap, before it waits for anything', () => {
    void writeClipboard('now');
    expect(writeText).toHaveBeenCalledWith('now');
  });

  // A first copy the browser refuses only after a second copy succeeded must not put the older value back on the
  // clipboard: only the latest copy may fall back to the copy by selection.
  it('copies no older value by selection over a newer copy', async () => {
    let board = '';
    execCommand.mockImplementation(() => {
      board = (document.querySelector('textarea') as HTMLTextAreaElement).value;
      return true;
    });
    let refuseFirst!: (reason: unknown) => void;
    writeText.mockImplementationOnce(() => new Promise<void>((_, reject) => (refuseFirst = reject)));
    writeText.mockImplementationOnce(async (text) => {
      board = text;
    });
    let latest = 0;
    const own = (id: number) => () => id === latest;

    latest = 1;
    const first = writeClipboard('first', own(1));
    latest = 2;
    await expect(writeClipboard('second', own(2))).resolves.toBe(true);
    refuseFirst(new Error('denied'));
    await expect(first).resolves.toBe(false);
    expect(board).toBe('second');
    expect(execCommand).not.toHaveBeenCalled();

    // Still the latest copy, a refusal falls back to the copy by selection as before.
    writeText.mockRejectedValueOnce(new Error('denied'));
    latest = 3;
    await expect(writeClipboard('third', own(3))).resolves.toBe(true);
    expect(board).toBe('third');
  });
});

describe('useCopyFeedback', () => {
  // Two copies: the first is refused late, after the second succeeded. The older value must not come back on the
  // clipboard by selection; the second stays there and its feedback shows. The write itself still starts at the tap.
  it('puts no older value back over a newer copy when the older one is refused late', async () => {
    let board = '';
    execCommand.mockImplementation(() => {
      board = (document.querySelector('textarea') as HTMLTextAreaElement).value;
      return true;
    });
    let refuseFirst!: (reason: unknown) => void;
    writeText.mockImplementationOnce(() => new Promise<void>((_, reject) => (refuseFirst = reject)));
    writeText.mockImplementationOnce(async (text) => {
      board = text;
    });
    const { result } = renderHook(() => useCopyFeedback());
    let first: Promise<void> | undefined;
    act(() => {
      first = result.current.copy('first', ADDRESS_COPIED);
    });
    expect(writeText).toHaveBeenLastCalledWith('first');
    await act(async () => result.current.copy('second', TXID_COPIED));
    expect(board).toBe('second');
    await act(async () => {
      refuseFirst(new Error('denied'));
      await first;
    });
    expect(board).toBe('second');
    expect(execCommand).not.toHaveBeenCalled();
    expect(result.current.feedback).toEqual({ text: TXID_COPIED, ok: true });
  });

  it('shows what was copied for a while, and a refused copy as such', async () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => useCopyFeedback());
    await act(async () => result.current.copy('x', TXID_COPIED));
    expect(result.current.feedback).toEqual({ text: TXID_COPIED, ok: true });
    act(() => jest.advanceTimersByTime(COPY_FEEDBACK_MS));
    expect(result.current.feedback).toBeUndefined();
    writeText.mockRejectedValueOnce(new Error('denied'));
    await act(async () => result.current.copy('x', TXID_COPIED));
    expect(result.current.feedback).toEqual({ text: COPY_FAILED, ok: false });
  });

  it('shows only the latest of two quick copies, for its full time', async () => {
    jest.useFakeTimers();
    let finishFirst: () => void = () => undefined;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)));
    const { result } = renderHook(() => useCopyFeedback());
    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.copy('a', TXID_COPIED);
    });
    writeText.mockRejectedValueOnce(new Error('denied'));
    execCommand.mockReturnValueOnce(true);
    await act(async () => result.current.copy('b', ADDRESS_COPIED));
    expect(result.current.feedback).toEqual({ text: ADDRESS_COPIED, ok: true });
    // The first copy finishes later: it neither replaces the newer result nor cuts its time short.
    await act(async () => {
      finishFirst();
      await first;
    });
    expect(result.current.feedback).toEqual({ text: ADDRESS_COPIED, ok: true });
    act(() => jest.advanceTimersByTime(COPY_FEEDBACK_MS - 1));
    expect(result.current.feedback).toEqual({ text: ADDRESS_COPIED, ok: true });
    act(() => jest.advanceTimersByTime(1));
    expect(result.current.feedback).toBeUndefined();
  });

  it('replaces a feedback that is still shown by the next copy, which keeps its full time', async () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => useCopyFeedback());
    await act(async () => result.current.copy('a', TXID_COPIED));
    act(() => jest.advanceTimersByTime(COPY_FEEDBACK_MS - 1000));
    expect(result.current.feedback).toEqual({ text: TXID_COPIED, ok: true });
    await act(async () => result.current.copy('b', ADDRESS_COPIED));
    expect(result.current.feedback).toEqual({ text: ADDRESS_COPIED, ok: true });
    // The timer of the first copy is gone: the second feedback stays its own COPY_FEEDBACK_MS.
    act(() => jest.advanceTimersByTime(COPY_FEEDBACK_MS - 1));
    expect(result.current.feedback).toEqual({ text: ADDRESS_COPIED, ok: true });
    act(() => jest.advanceTimersByTime(1));
    expect(result.current.feedback).toBeUndefined();
  });

  it('drops the feedback and a copy still running on reset', async () => {
    jest.useFakeTimers();
    const feedbackTimers = spyFeedbackTimers();
    const { result } = renderHook(() => useCopyFeedback());
    await act(async () => result.current.copy('a', ADDRESS_COPIED));
    expect(feedbackTimers()).toBe(1);
    act(() => result.current.reset());
    expect(result.current.feedback).toBeUndefined();
    let finish: () => void = () => undefined;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    let copying: Promise<void> = Promise.resolve();
    act(() => {
      copying = result.current.copy('b', ADDRESS_COPIED);
    });
    act(() => result.current.reset());
    await act(async () => {
      finish();
      await copying;
    });
    expect(result.current.feedback).toBeUndefined();
    // No timer of a dropped copy is left behind.
    expect(feedbackTimers()).toBe(0);
  });

  it('sets nothing after the screen is gone, and leaves no timer behind', async () => {
    jest.useFakeTimers();
    const feedbackTimers = spyFeedbackTimers();
    let finish: () => void = () => undefined;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    const { result, unmount } = renderHook(() => useCopyFeedback());
    let copying: Promise<void> = Promise.resolve();
    act(() => {
      copying = result.current.copy('x', TXID_COPIED);
    });
    unmount();
    await act(async () => {
      finish();
      await copying;
    });
    expect(result.current.feedback).toBeUndefined();
    // A copy that finishes after the screen is gone starts no feedback timer (React drops its state update anyway).
    expect(feedbackTimers()).toBe(0);
  });

  it('stops a running feedback timer when the screen is gone', async () => {
    jest.useFakeTimers();
    const feedbackTimers = spyFeedbackTimers();
    const { result, unmount } = renderHook(() => useCopyFeedback());
    await act(async () => result.current.copy('x', TXID_COPIED));
    expect(feedbackTimers()).toBe(1);
    unmount();
    expect(feedbackTimers()).toBe(0);
  });
});

describe('the transaction ID on "Payment sent"', () => {
  function renderDone() {
    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        network="regtest"
        progress={{ status: 'done', input: INPUT, review: REVIEW, result: { txid: TXID } }}
      />,
    );
  }

  it('says visibly and to screen readers that the transaction ID was copied', async () => {
    renderDone();
    const status = screen.getByTestId('passkey-send-copy-status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toBeEmptyDOMElement();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy transaction ID' })));
    expect(writeText).toHaveBeenCalledWith(TXID);
    expect(status).toHaveTextContent(TXID_COPIED);
    expect(status).not.toHaveClass('sr-only');
    // The icon turns into a check while the copy is confirmed.
    expect(screen.getByTestId('passkey-send-copied-icon')).toBeInTheDocument();
  });

  it('says so when the clipboard refused the copy', async () => {
    writeText.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    renderDone();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy transaction ID' })));
    expect(screen.getByTestId('passkey-send-copy-status')).toHaveTextContent(COPY_FAILED);
    expect(screen.queryByTestId('passkey-send-copied-icon')).not.toBeInTheDocument();
  });

  it('says so when the browser has no clipboard', async () => {
    clipboard(undefined);
    renderDone();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy transaction ID' })));
    expect(screen.getByTestId('passkey-send-copy-status')).toHaveTextContent(COPY_FAILED);
  });
});

describe('the receive address', () => {
  function renderReceive() {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    render(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin"
        readReceive={() => ADDR}
        onReceiveError={jest.fn()}
      />,
    );
  }

  it('says visibly and to screen readers that the address was copied, for longer than a glance', async () => {
    jest.useFakeTimers();
    renderReceive();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy' })));
    expect(writeText).toHaveBeenCalledWith(ADDR);
    expect(screen.getByTestId('passkey-receive-copy-status')).toHaveTextContent(ADDRESS_COPIED);
    expect(screen.getByTestId('passkey-receive-copy-status')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    // Half a second, as before, is not enough to see it; it stays for COPY_FEEDBACK_MS.
    act(() => jest.advanceTimersByTime(1000));
    expect(screen.getByTestId('passkey-receive-copy-status')).toHaveTextContent(ADDRESS_COPIED);
    act(() => jest.advanceTimersByTime(COPY_FEEDBACK_MS));
    expect(screen.getByTestId('passkey-receive-copy-status')).toBeEmptyDOMElement();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });

  it('drops the feedback when another address is shown, which is not on the clipboard', async () => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    render(
      <PasskeyReceivePanel
        families={['bitcoin', 'evm']}
        bitcoinLabel="Bitcoin"
        readReceive={(family) => (family === 'evm' ? '0x1111111111111111111111111111111111111111' : ADDR)}
        onReceiveError={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Bitcoin' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy' })));
    expect(screen.getByTestId('passkey-receive-copy-status')).toHaveTextContent(ADDRESS_COPIED);
    fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute(
      'aria-label',
      '0x1111111111111111111111111111111111111111',
    );
    expect(screen.getByTestId('passkey-receive-copy-status')).toBeEmptyDOMElement();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });

  it('says so when the clipboard refused the copy, and never claims Copied', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    renderReceive();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy' })));
    expect(screen.getByTestId('passkey-receive-copy-status')).toHaveTextContent(COPY_FAILED);
    expect(screen.queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument();
    // Visible on the tile itself: the fitted receive page has no room for a line under its tiles.
    expect(screen.getByRole('button', { name: COPY_REFUSED_TILE })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-receive-copy-status')).toHaveClass('sr-only');
  });
});
