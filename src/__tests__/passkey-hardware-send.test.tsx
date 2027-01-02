// The send view of a device account around the wallet's send panel: the panel is replaced by a stand-in that hands out
// its props, the payment itself (passkey-hardware-payment.ts) by one that answers what a case needs.
const mockSend = jest.fn();
const mockResubmit = jest.fn();
const mockDeviceSend = jest.fn();
const mockSettings = jest.fn();
const mockKept = jest.fn();
const mockKeep = jest.fn();
const mockForget = jest.fn();
const mockClaim = jest.fn();
const mockHold = jest.fn();
// What the record says of the payment this view leaves.
const mockLeave = jest.fn();
const mockOutcome = jest.fn();
const mockWalletApi = { getBitcoinFees: jest.fn(), getBtcValue: jest.fn(), checkDestination: jest.fn() };
let mockDestinationCheck = false;
let mockPanel: Record<string, unknown> = {};

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../contexts/layout.context', () => ({ useLayoutContext: () => undefined }));
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: () => mockWalletApi }));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  useWalletFeature: () => mockDestinationCheck,
}));
jest.mock('../components/home/wallet/passkey-hardware-payment', () => ({
  sendFromDevice: (...args: unknown[]) => mockSend(...args),
  resubmitFromDevice: (...args: unknown[]) => mockResubmit(...args),
  outcomeFromDevice: (...args: unknown[]) => mockOutcome(...args),
}));
jest.mock('../components/home/wallet/passkey-hardware-kept', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-hardware-kept'),
  keptPayments: async (...args: unknown[]) => (await mockKept(...args)) ?? [],
  keepPayment: (...args: unknown[]) => mockKeep(...args),
  forgetPayment: (...args: unknown[]) => mockForget(...args),
  claimPayment: (...args: unknown[]) => mockClaim(...args),
  holdPayment: async (...args: unknown[]) => mockHold(...args),
  leavePayment: async (...args: unknown[]) => (await mockLeave(...args)) ?? 'unsent',
  newView: () => 'view-1',
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ deviceSend: mockDeviceSend, walletSettings: mockSettings }),
}));
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  DangerNotice: ({ title }: { title: string }) => <p role="alert">{title}</p>,
  paymentErrorText: (error: { message: string }) => `text of ${error.message}`,
  PasskeySendPanel: (props: Record<string, unknown>) => {
    mockPanel = props;
    return <div>{(props.signing as { note: JSX.Element }).note}</div>;
  },
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps, JSX } from 'react';
import { FeatureFlags } from '../config/feature-flags';
import { SEND_WITHDRAWN, type HardwareWalletEntry } from '../components/home/wallet/passkey-hardware-api';
import type { ConnectedDevice, HardwareDevices } from '../components/home/wallet/passkey-hardware-devices';
import PasskeyHardwareSend, { CONFIRM_AGAIN, CONFIRM_ON_BITBOX } from '../components/home/wallet/passkey-hardware-send';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';
import type { KeptPayment } from '../components/home/wallet/passkey-hardware-kept';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import type { PasskeySendPanel, SendInput, SendReview } from '../components/home/wallet/passkey-transfer';

type Panel = ComponentProps<typeof PasskeySendPanel>;
const panel = () => mockPanel as unknown as Panel;

const SESSION: OpenPasskey = { token: 'token', bitcoinNetwork: 'regtest' };
const XPUB =
  'xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V';
const WALLET = { id: 'w1', descriptor: `wpkh([f23a9c01/84h/1h/0h]${XPUB}/<0;1>/*)` } as HardwareWalletEntry;
const INPUT: SendInput = { destination: 'bcrt1qto', amount: '15000', feeRate: 'normal' };
const REVIEW: SendReview = { destination: 'bcrt1qto', amount: 15000, fee: 141, feeRate: 1, change: 1 };
const ACCOUNT = { originKey: () => 'key' };
const SENT = { txid: 'a'.repeat(64) };
const coded = (code: string) => Object.assign(new Error(code), { code });

const signPsbt = jest.fn();
const device = { device: 'bitbox02', signer: { account: () => ACCOUNT, signPsbt } } as unknown as ConnectedDevice;
const close = jest.fn();
const giveUpConnect = jest.fn();
const devices = {
  giveUpConnect,
  ask: (held: ConnectedDevice, request: (signer: unknown) => unknown) => request(held.signer),
  close,
} as unknown as HardwareDevices;

// One send of the wallet client. `close` is the lock or the lost internet, which it follows until it is released.
function deviceSend() {
  const abort = new AbortController();
  let released = false;
  const made = {
    ended: abort.signal,
    closed: false,
    end: jest.fn(() => abort.abort()),
    release: jest.fn(() => {
      released = true;
    }),
    close: () => {
      if (released) return;
      if (!abort.signal.aborted) made.closed = true;
      made.end();
    },
  };
  return made;
}
let send = deviceSend();
const untilEnded = (over: { ended: AbortSignal }) =>
  new Promise((_, reject) => over.ended.addEventListener('abort', () => reject(coded('sign-check-refused'))));

const props = {
  accountDevice: jest.fn(),
  loadWallet: jest.fn(),
  onEnded: jest.fn(),
  onHeld: jest.fn(),
  onFit: jest.fn(),
  onSubmitted: jest.fn(),
  onLeave: jest.fn(),
  submittedRow: jest.fn(),
  wallet: WALLET,
  onDone: jest.fn(),
};

// The sentences handed to the page; the start of a payment clears the one before with undefined.
const sentences = () => props.onEnded.mock.calls.map(([sentence]) => sentence).filter((sentence) => sentence);

const view = (offered: boolean) => (
  <PasskeyHardwareSend session={SESSION} availableSats="200000" devices={devices} offered={offered} {...props} />
);
const show = () => render(view(true));

function pay(confirm: (review: SendReview) => Promise<boolean> = async () => true) {
  let outcome!: Promise<unknown>;
  act(() => {
    outcome = (panel().send(INPUT, confirm) as Promise<unknown>).catch((error: unknown) => error);
  });
  return outcome;
}

const flags = { data: FeatureFlags.walletDataCentral, fiat: FeatureFlags.walletFiatValues };

beforeEach(() => {
  jest.resetAllMocks();
  send = deviceSend();
  mockDeviceSend.mockReturnValue(send);
  mockSettings.mockResolvedValue({ currency: 'EUR' });
  props.accountDevice.mockResolvedValue(device);
  props.loadWallet.mockResolvedValue(WALLET);
  close.mockResolvedValue(undefined);
  mockDestinationCheck = false;
  FeatureFlags.walletDataCentral = true;
  FeatureFlags.walletFiatValues = true;
});

afterAll(() => {
  FeatureFlags.walletDataCentral = flags.data;
  FeatureFlags.walletFiatValues = flags.fiat;
});

describe('the send of a device account', () => {
  it('shows the send panel of the wallet with the balance of this account and without a sale', async () => {
    show();
    expect(panel()).toMatchObject({ network: 'regtest', availableSats: '200000', sellDisabled: true });
    expect(panel().fiat).toEqual({ currency: 'CHF', load: mockWalletApi.getBtcValue, blockchain: 'BitcoinRegtest' });
    expect(panel().checkDestination).toBeUndefined();
    // The glass design opens on the form with the amount and the address, in the frame for it. No way to buy or receive
    // is offered there: both are of the open wallet, not of this account.
    expect(panel()).toMatchObject({ form: true, onFit: props.onFit });
    expect(panel().onReceive).toBeUndefined();
    void panel().loadFees();
    expect(mockWalletApi.getBitcoinFees).toHaveBeenCalledWith('BitcoinRegtest');
    // The currency the account keeps at wallet-api replaces CHF once it is in.
    await waitFor(() => expect(panel().fiat?.currency).toBe('EUR'));
    panel().onDone();
    expect(props.onDone).toHaveBeenCalled();
  });

  it.each([
    ['is refused', () => mockSettings.mockRejectedValue(new Error('500'))],
    ['names a currency the wallet does not show', () => mockSettings.mockResolvedValue({ currency: 'XXX' })],
  ])('keeps CHF when the read of the currency %s', async (_name, prepare) => {
    prepare();
    show();
    await act(async () => undefined);
    expect(panel().fiat?.currency).toBe('CHF');
  });

  // Another session changed it: wallet-api sends no event for that, but every `ready` raises the live version.
  it('follows the currency of the account with every live version, and hands the panel that version', async () => {
    show();
    await waitFor(() => expect(panel().fiat?.currency).toBe('EUR'));
    const before = panel().live as number;
    let late!: (settings: unknown) => void;
    mockSettings.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    act(() => publishLiveVersion());
    expect(panel().live).toBe(before + 1);
    mockSettings.mockResolvedValue({ currency: 'USD' });
    act(() => publishLiveVersion());
    await waitFor(() => expect(panel().fiat?.currency).toBe('USD'));
    await act(async () => late({ currency: 'CHF' }));
    expect(panel().fiat?.currency).toBe('USD');
  });

  // Events may start the next read before the last one is answered: every answer still counts.
  it('follows the currency while events never rest, and takes no answer of another session', async () => {
    const answers: ((settings: unknown) => void)[] = [];
    mockSettings.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const { rerender } = show();
    act(() => publishLiveVersion());
    await act(async () => answers[0]({ currency: 'EUR' }));
    expect(panel().fiat?.currency).toBe('EUR');
    act(() => publishLiveVersion());
    await act(async () => answers[1]({ currency: 'USD' }));
    expect(panel().fiat?.currency).toBe('USD');
    rerender(
      <PasskeyHardwareSend
        session={{ ...SESSION, token: 'other' }}
        availableSats="200000"
        devices={devices}
        offered={true}
        {...props}
      />,
    );
    await act(async () => answers[2]({ currency: 'EUR' }));
    expect(panel().fiat?.currency).toBe('USD');
    await act(async () => answers[3]({ currency: 'CHF' }));
    expect(panel().fiat?.currency).toBe('CHF');
  });

  // The page closes the device in the same step. The send of the wallet client hears of the lost internet by itself, but
  // possibly only after the closed device failed its request; the stand-in here does not hear of it at all.
  it('ends a payment itself in the step in which the internet is lost', async () => {
    mockSend.mockImplementation((over: { ended: AbortSignal }) => untilEnded(over));
    show();
    const outcome = pay();
    await act(async () => undefined);
    expect(send.end).not.toHaveBeenCalled();
    try {
      await act(async () => {
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
        window.dispatchEvent(new Event('offline'));
      });
      expect(send.end).toHaveBeenCalledTimes(1);
      expect(await outcome).toMatchObject({ code: 'sign-check-refused' });
    } finally {
      await act(async () => {
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
        window.dispatchEvent(new Event('online'));
      });
    }
  });

  it('shows no fiat value and asks for no currency while the wallet shows none', () => {
    FeatureFlags.walletFiatValues = false;
    show();
    expect(panel().fiat).toBeUndefined();
    expect(mockSettings).not.toHaveBeenCalled();
  });

  it('reads the currency of this device while the account keeps none', () => {
    FeatureFlags.walletDataCentral = false;
    show();
    expect(panel().fiat?.currency).toBe('CHF');
    expect(mockSettings).not.toHaveBeenCalled();
  });

  it('checks the destination at wallet-api where it offers the check', () => {
    mockDestinationCheck = true;
    show();
    void panel().checkDestination?.('text');
    expect(mockWalletApi.checkDestination).toHaveBeenCalledWith({ input: 'text', blockchain: 'BitcoinRegtest' });
  });

  it('prepares from a fresh wallet list and has the BitBox02 sign, with what to do on its screen', async () => {
    let signed!: (psbt: string) => void;
    signPsbt.mockReturnValue(new Promise((resolve) => (signed = resolve)));
    mockSend.mockImplementation(async (_send, _wallet, _input, confirm) => {
      await confirm(REVIEW);
      await mockDeviceSend.mock.calls[0][1].signer.signPsbt('psbt', 'context');
      return SENT;
    });
    show();
    const outcome = pay();
    expect(await screen.findByText(CONFIRM_ON_BITBOX)).toBeInTheDocument();
    expect(mockDeviceSend).toHaveBeenCalledWith(
      SESSION,
      { account: ACCOUNT, signer: { signPsbt: expect.any(Function) } },
      expect.any(Function),
    );
    expect(mockSend).toHaveBeenCalledWith(send, WALLET, INPUT, expect.any(Function), expect.any(Function), true);
    expect(signPsbt).toHaveBeenCalledWith('psbt', 'context');
    await act(async () => signed('signed'));
    await expect(outcome).resolves.toBe(SENT);
    expect(screen.queryByText(CONFIRM_ON_BITBOX)).not.toBeInTheDocument();
    expect(props.onSubmitted).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });

  it('reloads nothing for a payment that was declined in its review', async () => {
    mockSend.mockImplementation(async (_send, _wallet, _input, confirm) => {
      await confirm(REVIEW);
      throw coded('send-cancelled');
    });
    show();
    await expect(pay(async () => false)).resolves.toMatchObject({ code: 'send-cancelled' });
    expect(props.onSubmitted).not.toHaveBeenCalled();
    expect(sentences()).toEqual([]);
    expect(close).not.toHaveBeenCalled();
  });

  it.each([
    ['the page was left while the device connected', undefined],
    ['the device answered no account', { device: 'bitbox02', signer: { account: () => undefined } }],
  ])('prepares nothing when %s', async (_name, answer) => {
    props.accountDevice.mockResolvedValueOnce(answer);
    show();
    await expect(pay()).resolves.toMatchObject({ code: 'sign-check-refused' });
    expect(props.loadWallet).not.toHaveBeenCalled();
    expect(mockDeviceSend).not.toHaveBeenCalled();
  });

  it('asks for the confirmation of a signed payment once more, with the reason', async () => {
    const answers: boolean[] = [];
    mockSend.mockImplementation(async (_send, _wallet, _input, _confirm, again) => {
      answers.push(await again(coded('first')));
      answers.push(await again(coded('second')));
      throw coded('send-cancelled');
    });
    show();
    const outcome = pay();
    expect(await screen.findByRole('alert')).toHaveTextContent('text of first');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: CONFIRM_AGAIN })));
    expect(await screen.findByRole('alert')).toHaveTextContent('text of second');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    await outcome;
    expect(answers).toEqual([true, false]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('gives a signed payment up with Back while its confirmation waits', async () => {
    const answers: boolean[] = [];
    mockSend.mockImplementation(async (_send, _wallet, _input, _confirm, again) => {
      answers.push(await again(coded('first')));
      throw coded('send-cancelled');
    });
    show();
    const outcome = pay();
    await screen.findByRole('alert');
    await act(async () => panel().signing?.onBack());
    await outcome;
    expect(answers).toEqual([false]);
    expect(send.end).not.toHaveBeenCalled();
  });

  // The device shows the payment and answers only when its connection is closed.
  function deviceShows(): void {
    let dropped!: (error: unknown) => void;
    signPsbt.mockReturnValue(new Promise((_, reject) => (dropped = reject)));
    close.mockImplementation(async () => dropped(coded('closed')));
    mockSend.mockImplementation((over) => {
      const { signer } = mockDeviceSend.mock.calls[0][1];
      signer.signPsbt('psbt', 'context').catch(() => undefined);
      return untilEnded(over);
    });
  }

  // The visitor gave it up and stays on the page: the panel says so, and the page keeps no sentence for later.
  it('ends the payment with Back while the device shows it, and drops the connection with what it shows', async () => {
    deviceShows();
    show();
    const outcome = pay();
    await screen.findByText(CONFIRM_ON_BITBOX);
    await act(async () => panel().signing?.onBack());
    await expect(outcome).resolves.toMatchObject({ code: 'sign-check-refused' });
    expect(send.end).toHaveBeenCalledTimes(1);
    expect(close.mock.calls).toEqual([[device]]);
    expect(sentences()).toEqual([]);
    expect(screen.queryByText(CONFIRM_ON_BITBOX)).not.toBeInTheDocument();
  });

  it('hands the page its sentence when the lock or the lost internet ended the payment', async () => {
    deviceShows();
    show();
    const outcome = pay();
    await screen.findByText(CONFIRM_ON_BITBOX);
    await act(async () => send.close());
    await outcome;
    expect(sentences()).toEqual(['text of sign-check-refused']);
    expect(close.mock.calls).toEqual([[device]]);
    // The next payment does not keep it.
    mockSend.mockResolvedValue(SENT);
    await pay();
    expect(props.onEnded).toHaveBeenLastCalledWith(undefined);
  });

  it.each(['submit-unknown', 'submit-refused'])(
    'says nothing of its own when the payment is locked during its submit and ends with %s',
    async (code) => {
      mockSend.mockImplementation(async () => {
        send.close();
        throw coded(code);
      });
      show();
      await pay();
      expect(sentences()).toEqual([]);
      // The device has answered already: its connection stays.
      expect(close).not.toHaveBeenCalled();
    },
  );

  // From the confirmed review the page keeps this view, until it is certain that there is no outcome to show.
  it.each([
    ['sent', () => Promise.resolve(SENT), [false, true]],
    ['submit-unknown', () => Promise.reject(coded('submit-unknown')), [false, true]],
    ['submit-refused', () => Promise.reject(coded('submit-refused')), [false, true]],
    ['sign-check-refused', () => Promise.reject(coded('sign-check-refused')), [false, true, false]],
  ])('has the page keep the view of a confirmed payment that ends with %s', async (_name, answer, held) => {
    mockSend.mockImplementation(async (_send, _wallet, _input, confirm) => {
      await confirm(REVIEW);
      return answer();
    });
    show();
    await pay();
    expect(props.onHeld.mock.calls).toEqual(held.map((value) => [value]));
  });

  it('holds no page for a payment that is confirmed as its view is left', async () => {
    let accept!: (yes: boolean) => void;
    mockSend.mockImplementation(async (_send, _wallet, _input, confirm) => {
      await confirm(REVIEW);
      throw coded('sign-check-refused');
    });
    const { unmount } = show();
    const outcome = pay(() => new Promise((resolve) => (accept = resolve)));
    await waitFor(() => expect(accept).toBeDefined());
    unmount();
    accept(true);
    await outcome;
    // The start of the payment and the end of the view.
    expect(props.onHeld.mock.calls).toEqual([[false], [false]]);
  });

  it.each<[string, (unmount: () => void) => void]>([
    ['Back leads from its outcome to the form', () => panel().signing?.onForm()],
    ['its view is left', (unmount) => unmount()],
  ])('holds the page no longer when %s', async (_name, leave) => {
    mockSend.mockImplementation(async (_send, _wallet, _input, confirm) => {
      await confirm(REVIEW);
      throw coded('submit-unknown');
    });
    const { unmount } = show();
    await pay();
    expect(props.onHeld).toHaveBeenLastCalledWith(true);
    act(() => leave(unmount));
    expect(props.onHeld).toHaveBeenLastCalledWith(false);
  });

  it.each<[string, () => unknown, () => void]>([
    ['its device', () => device, () => expect(props.loadWallet).toHaveBeenCalledTimes(1)],
    ['the wallet list', () => WALLET, () => expect(props.loadWallet).toHaveBeenCalledTimes(2)],
  ])('starts nothing for a payment whose wait for %s ends after the next one runs', async (what, answer, reads) => {
    let late!: (value: unknown) => void;
    const waiting = new Promise((resolve) => (late = resolve));
    (what === 'its device' ? props.accountDevice : props.loadWallet).mockReturnValueOnce(waiting);
    mockSend.mockImplementation(untilEnded);
    show();
    const first = pay();
    await act(async () => undefined);
    const second = pay();
    await waitFor(() => expect(mockSend).toHaveBeenCalledTimes(1));
    await act(async () => late(answer()));
    await expect(first).resolves.toMatchObject({ code: 'sign-check-refused' });
    reads();
    expect(mockDeviceSend).toHaveBeenCalledTimes(1);
    expect(send.release).not.toHaveBeenCalled();
    // A lock still reaches the payment that runs, and so does Back.
    await act(async () => send.close());
    await expect(second).resolves.toMatchObject({ code: 'sign-check-refused' });
    expect(sentences()).toEqual(['text of sign-check-refused']);
  });

  it('starts nothing for a payment whose view was left while it waited', async () => {
    let late!: (value: unknown) => void;
    props.loadWallet.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    const { unmount } = show();
    const outcome = pay();
    await act(async () => undefined);
    unmount();
    late(WALLET);
    await expect(outcome).resolves.toMatchObject({ code: 'sign-check-refused' });
    expect(mockDeviceSend).not.toHaveBeenCalled();
    expect(sentences()).toEqual([]);
  });

  // Back from "Preparing" leaves the first payment running: the next one ends it, and what it still ends with changes
  // nothing of the next one.
  it('ends a payment that still runs when the next one starts, and keeps the next one on the screen', async () => {
    const [first, second] = [deviceSend(), deviceSend()];
    mockDeviceSend.mockReturnValueOnce(first).mockReturnValueOnce(second);
    let settle!: (error: unknown) => void;
    mockSend.mockReturnValueOnce(new Promise((_, reject) => (settle = reject)));
    show();
    const one = pay();
    await waitFor(() => expect(mockSend).toHaveBeenCalledTimes(1));
    signPsbt.mockReturnValue(new Promise(() => undefined));
    mockSend.mockImplementation((over) => {
      void mockDeviceSend.mock.calls[1][1].signer.signPsbt('psbt', 'context');
      return untilEnded(over);
    });
    const two = pay();
    expect(first.end).toHaveBeenCalledTimes(1);
    expect(first.release).toHaveBeenCalledTimes(1);
    await screen.findByText(CONFIRM_ON_BITBOX);
    await act(async () => settle(coded('sign-check-refused')));
    await one;
    expect(screen.getByText(CONFIRM_ON_BITBOX)).toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();
    await act(async () => panel().signing?.onBack());
    await two;
    expect(second.end).toHaveBeenCalledTimes(1);
  });

  it('leaves the screen of the next payment alone when the device answers a request of the one before late', async () => {
    let signed!: (psbt: string) => void;
    signPsbt.mockReturnValueOnce(new Promise((resolve) => (signed = resolve)));
    mockSend.mockImplementation((over) => {
      const { signer } = mockDeviceSend.mock.calls[mockDeviceSend.mock.calls.length - 1][1];
      void signer.signPsbt('psbt', 'context');
      return untilEnded(over);
    });
    const [first, second] = [deviceSend(), deviceSend()];
    mockDeviceSend.mockReturnValueOnce(first).mockReturnValueOnce(second);
    show();
    void pay();
    await screen.findByText(CONFIRM_ON_BITBOX);
    signPsbt.mockReturnValue(new Promise(() => undefined));
    void pay();
    await waitFor(() => expect(signPsbt).toHaveBeenCalledTimes(2));
    await act(async () => signed('late'));
    expect(screen.getByText(CONFIRM_ON_BITBOX)).toBeInTheDocument();
  });

  it('gives the connect of its device up when the view is left', () => {
    const { unmount } = show();
    expect(giveUpConnect).not.toHaveBeenCalled();
    unmount();
    expect(giveUpConnect).toHaveBeenCalledTimes(1);
  });

  it('ends a payment the device shows when the account can send no more, and hands the page its sentence', async () => {
    deviceShows();
    const { rerender } = show();
    const outcome = pay();
    await screen.findByText(CONFIRM_ON_BITBOX);
    await act(async () => rerender(view(false)));
    await expect(outcome).resolves.toMatchObject({ code: 'sign-check-refused' });
    expect(close.mock.calls).toEqual([[device]]);
    expect(sentences()).toEqual([SEND_WITHDRAWN]);
    expect(props.onHeld).toHaveBeenLastCalledWith(false);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['was sent', () => Promise.resolve(SENT)],
    ['may have been sent', () => Promise.reject(coded('submit-unknown'))],
  ])('says nothing of its own when the account can send no more during a submit that %s', async (_name, answer) => {
    let settle!: () => void;
    mockSend.mockImplementation(async (_send, _wallet, _input, confirm) => {
      await confirm(REVIEW);
      return new Promise((resolve) => (settle = () => resolve(answer())));
    });
    const { rerender } = show();
    const outcome = pay();
    await waitFor(() => expect(settle).toBeDefined());
    await act(async () => rerender(view(false)));
    await act(async () => settle());
    await outcome;
    expect(sentences()).toEqual([]);
    expect(props.onHeld).toHaveBeenLastCalledWith(true);
  });

  it('does nothing on Back before a payment runs', () => {
    show();
    expect(() => panel().signing?.onBack()).not.toThrow();
    expect(send.end).not.toHaveBeenCalled();
  });

  it('stops following a payment when the next one starts, and ends the running one when the view is left', async () => {
    mockSend.mockRejectedValue(coded('InsufficientFunds'));
    const { unmount } = show();
    await pay();
    expect(send.release).not.toHaveBeenCalled();
    const next = deviceSend();
    mockDeviceSend.mockReturnValue(next);
    await pay();
    expect(send.release).toHaveBeenCalledTimes(1);
    expect(next.end).not.toHaveBeenCalled();
    unmount();
    expect(next.end).toHaveBeenCalledTimes(1);
    expect(next.release).toHaveBeenCalledTimes(1);
  });

  it('submits a kept payment again on the send that signed it, and reloads also after a failure', async () => {
    const kept = Object.assign(coded('submit-refused'), {
      prepared: { prepare: { prepareId: 'p1' } },
      signed: SENT,
    });
    mockSend.mockRejectedValue(kept);
    show();
    await pay();
    mockResubmit.mockResolvedValueOnce(SENT).mockRejectedValueOnce(kept);
    const reloads = props.onSubmitted.mock.calls.length;
    await expect(panel().resubmit?.(kept, INPUT, REVIEW)).resolves.toBe(SENT);
    await expect(panel().resubmit?.(kept, INPUT, REVIEW)).rejects.toBe(kept);
    expect(mockResubmit).toHaveBeenCalledWith(send, kept);
    expect(props.onSubmitted).toHaveBeenCalledTimes(reloads + 2);
    // Only the refusal ends it, for this view: that wallet-api took the payment does not.
    expect(mockLeave.mock.calls).toEqual([['w1', 'view-1', 'p1']]);
    expect(mockForget).not.toHaveBeenCalled();
  });

  const KEPT = {
    prepared: { prepare: { prepareId: 'p1' } },
    signed: { hex: '00', ...SENT },
    input: INPUT,
    review: REVIEW,
  };

  const refusedWith = (code: string, retryable: boolean) =>
    Object.assign(coded('submit-refused'), { refusal: { code, userMessage: 'Refused.', retryable } });
  const own = [['w1', 'view-1', 'p1']];

  // What a submit ends with, what the record says of the payment then, and what becomes of the record and of the failure
  // this view shows while wallet-api does not say the outcome.
  const forNow = () => refusedWith('PaymentUnresolved', true);
  const ended = () => coded('sign-check-refused');
  it.each<[string, () => Error, string, string, unknown[][], unknown[][]]>([
    ['an unknown outcome', () => coded('submit-unknown'), 'unsent', 'submit-unknown', [], []],
    ['a refusal for now', forNow, 'unsent', 'submit-refused', own, []],
    ['one while another view sends it', forNow, 'held', 'submit-unknown', own, []],
    ['one while the record says nothing', forNow, 'unknown', 'submit-unknown', own, []],
    ['a refusal for good', () => refusedWith('PrepareExpired', false), 'held', 'submit-refused', [], [['w1', 'p1']]],
    ['a final refusal of something else', () => refusedWith('Unknown', false), 'unsent', 'submit-unknown', [], []],
    ['an end before the submit', ended, 'unsent', 'sign-check-refused', own, []],
    ['one while another view sends it', ended, 'held', 'submit-unknown', own, []],
  ])('keeps the payment before its submit, and after %s as it says', async (_n, answer, leaving, code, left, over) => {
    mockLeave.mockResolvedValue(leaving);
    mockOutcome.mockRejectedValue(coded('submit-unknown'));
    mockSend.mockImplementation(async (_send, _wallet, _input, confirm) => {
      await confirm(REVIEW);
      await mockDeviceSend.mock.calls[0][2](KEPT.prepared, KEPT.signed, undefined, false);
      throw answer();
    });
    show();
    await expect(pay()).resolves.toMatchObject({ code });
    expect(mockLeave.mock.calls).toEqual(left);
    expect(mockForget.mock.calls).toEqual(over);
    // What stays open holds the next payment off.
    expect(mockHold).toHaveBeenCalledTimes(code === 'submit-unknown' ? 1 : 0);
    expect(props.onHeld).toHaveBeenLastCalledWith(code !== 'sign-check-refused');
    expect(mockKeep).toHaveBeenCalledWith(
      'w1',
      'view-1',
      KEPT.prepared,
      KEPT.signed,
      undefined,
      { input: INPUT, review: REVIEW },
      expect.any(Function),
    );
  });

  // wallet-api is asked where neither the refusal nor the record says how the payment ended.
  it.each<[string, () => Error, string, () => Promise<unknown>, object, unknown[][]]>([
    ['was sent', forNow, 'unknown', async () => SENT, SENT, []],
    ['is in a block', forNow, 'unknown', async () => ({ ...SENT, status: 'confirmed' }), SENT, [['w1', 'p1']]],
    [
      'was never sent, and offers no submit of it again',
      forNow,
      'unknown',
      () => Promise.reject(refusedWith('PaymentNotSubmitted', false)),
      { code: 'submit-refused', refusal: { code: 'PaymentNotSubmitted' } },
      [['w1', 'p1']],
    ],
    [
      'was never sent, and keeps the final refusal',
      () => refusedWith('Unknown', false),
      'unsent',
      () => Promise.reject(refusedWith('PaymentNotSubmitted', false)),
      { code: 'submit-refused', refusal: { code: 'Unknown' } },
      [['w1', 'p1']],
    ],
  ])('shows what wallet-api says: the payment %s', async (_name, answer, leaving, outcome, shown, over) => {
    mockLeave.mockResolvedValue(leaving);
    mockOutcome.mockImplementation(outcome);
    mockSend.mockImplementation(async (_send, _wallet, _input, confirm) => {
      await confirm(REVIEW);
      await mockDeviceSend.mock.calls[0][2](KEPT.prepared, KEPT.signed, undefined, false);
      throw answer();
    });
    show();
    await expect(pay()).resolves.toMatchObject(shown);
    expect(mockOutcome).toHaveBeenCalledWith(send, expect.objectContaining({ code: 'submit-unknown' }));
    // The record is there before wallet-api is asked.
    expect(mockHold.mock.invocationCallOrder[0]).toBeLessThan(mockOutcome.mock.invocationCallOrder[0]);
    expect(mockForget.mock.calls).toEqual(over);
  });

  // An earlier submit of it had no answer: no refusal of the next one proves that it was not sent, unless it is final.
  it.each<[string, () => Error, string | undefined, unknown[][]]>([
    ['is refused for now', () => refusedWith('PaymentUnresolved', true), 'submit-unknown', []],
    ['is refused for good', () => refusedWith('PaymentNotSubmitted', false), 'submit-refused', [['w1', 'p1']]],
    ['never starts', () => new Error('offline'), undefined, []],
  ])('keeps a payment that may have been sent when its next submit %s', async (_name, answer, code, over) => {
    const failure = Object.assign(coded('submit-unknown'), KEPT);
    show();
    mockResubmit.mockRejectedValueOnce(answer());
    const error = await panel()
      .resubmit?.(failure, INPUT, REVIEW)
      .catch((caught: unknown) => caught);
    expect((error as { code?: string }).code).toBe(code);
    expect(mockLeave).not.toHaveBeenCalled();
    expect(mockForget.mock.calls).toEqual(over);
  });

  it('leaves a signed payment whose confirmation is asked again, for its own view alone', async () => {
    mockSend.mockImplementation(async (_send, _wallet, _input, _confirm, again) => {
      await mockDeviceSend.mock.calls[0][2](KEPT.prepared, KEPT.signed, undefined, false);
      await again(coded('first'));
      return SENT;
    });
    show();
    const outcome = pay();
    await screen.findByRole('alert');
    expect(mockLeave.mock.calls).toEqual(own);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: CONFIRM_AGAIN })));
    await outcome;
    expect(mockForget).not.toHaveBeenCalled();
  });

  it('submits a payment the device kept again with the account key of the list, and asks no device', async () => {
    const { rerender } = render(
      <PasskeyHardwareSend
        session={SESSION}
        devices={devices}
        offered
        {...props}
        availableSats={undefined}
        kept={KEPT as unknown as KeptPayment}
      />,
    );
    const progress = panel().progress as { status: string; failure: unknown };
    expect(progress).toMatchObject({
      status: 'failed',
      input: INPUT,
      review: REVIEW,
      failure: { code: 'submit-unknown' },
    });
    mockResubmit.mockRejectedValueOnce(coded('submit-unknown')).mockResolvedValueOnce(SENT);
    await expect(panel().resubmit?.(progress.failure, INPUT, REVIEW)).rejects.toMatchObject({ code: 'submit-unknown' });
    expect(mockForget).not.toHaveBeenCalled();
    await expect(panel().resubmit?.(progress.failure, INPUT, REVIEW)).resolves.toBe(SENT);
    expect(mockForget).not.toHaveBeenCalled();
    mockResubmit.mockResolvedValueOnce({ ...SENT, status: 'confirmed' });
    await panel().resubmit?.(progress.failure, INPUT, REVIEW);
    expect(mockForget.mock.calls).toEqual([['w1', 'p1']]);
    expect(mockDeviceSend).toHaveBeenCalledTimes(1);
    const { account, signer } = mockDeviceSend.mock.calls[0][1];
    expect(account.bitcoinAccount()).toEqual({ path: "m/84'/1'/0'", xpub: XPUB, fingerprint: 'f23a9c01' });
    await expect(signer.signPsbt()).rejects.toMatchObject({ code: 'sign-check-refused' });
    // A submit that may not be the first needs the record; only a first one writes it.
    await mockDeviceSend.mock.calls[0][2](KEPT.prepared, KEPT.signed, undefined, true);
    expect(mockClaim.mock.calls).toEqual(own);
    // Only a record that is gone is put back before the outcome is asked; the last submit failed without an answer.
    const held = mockHold.mock.calls.length;
    for (const [code, puts] of [
      ['payment-record-unavailable', 0],
      ['payment-record-gone', 1],
    ] as const) {
      mockClaim.mockRejectedValueOnce(coded(code));
      const submit = mockDeviceSend.mock.calls[0][2](KEPT.prepared, KEPT.signed, undefined, true);
      await expect(submit).rejects.toMatchObject({ code });
      expect(mockHold).toHaveBeenCalledTimes(held + puts);
    }
    expect(mockKeep).not.toHaveBeenCalled();
    await mockDeviceSend.mock.calls[0][2](KEPT.prepared, KEPT.signed, undefined, false);
    expect(mockKeep).toHaveBeenCalledTimes(1);
    expect(props.accountDevice).not.toHaveBeenCalled();
    rerender(<div />);
  });

  it('submits none whose account the list names without a key', async () => {
    render(
      <PasskeyHardwareSend
        session={SESSION}
        devices={devices}
        offered
        {...props}
        availableSats={undefined}
        wallet={{ ...WALLET, descriptor: null }}
        kept={KEPT as unknown as KeptPayment}
      />,
    );
    const { failure } = panel().progress as { failure: unknown };
    await expect(panel().resubmit?.(failure, INPUT, REVIEW)).rejects.toMatchObject({ code: 'PaymentUnresolved' });
    expect(mockForget).not.toHaveBeenCalled();
  });

  it('prepares nothing while an earlier payment has no outcome', async () => {
    mockKept.mockResolvedValue([KEPT]);
    show();
    await expect(pay()).resolves.toMatchObject({ code: 'PaymentUnresolved' });
    expect(props.submittedRow).toHaveBeenCalledWith({ prepareId: 'p1', txid: SENT.txid });
    expect(props.accountDevice).not.toHaveBeenCalled();
    // The network has it.
    props.submittedRow.mockReturnValue({ txid: SENT.txid, status: 'broadcast' });
    await pay();
    expect(props.accountDevice).toHaveBeenCalledTimes(1);
  });

  it('asks the account for the payment it submitted by its id, and for any other one by its transaction', async () => {
    mockSend.mockImplementation(async (_send, _wallet, _input, confirm) => {
      await confirm(REVIEW);
      await mockDeviceSend.mock.calls[0][2](KEPT.prepared, KEPT.signed, undefined, false);
      return SENT;
    });
    show();
    await pay();
    panel().submittedRow?.(SENT.txid);
    expect(props.submittedRow).toHaveBeenLastCalledWith({ prepareId: 'p1', txid: SENT.txid });
    panel().submittedRow?.('b'.repeat(64));
    expect(props.submittedRow).toHaveBeenLastCalledWith({ txid: 'b'.repeat(64) });
  });
});
