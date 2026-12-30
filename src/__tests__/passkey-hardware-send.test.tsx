// The send view of a device account around the wallet's send panel: the panel is replaced by a stand-in that hands out
// its props, the payment itself (passkey-hardware-payment.ts) by one that answers what a case needs.
const mockSend = jest.fn();
const mockResubmit = jest.fn();
const mockDeviceSend = jest.fn();
const mockSettings = jest.fn();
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
import type { HardwareWalletEntry } from '../components/home/wallet/passkey-hardware-api';
import type { ConnectedDevice, HardwareDevices } from '../components/home/wallet/passkey-hardware-devices';
import PasskeyHardwareSend, { CONFIRM_AGAIN, CONFIRM_ON_BITBOX } from '../components/home/wallet/passkey-hardware-send';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import type { PasskeySendPanel, SendInput, SendReview } from '../components/home/wallet/passkey-transfer';

type Panel = ComponentProps<typeof PasskeySendPanel>;
const panel = () => mockPanel as unknown as Panel;

const SESSION: OpenPasskey = { token: 'token', bitcoinNetwork: 'regtest' };
const WALLET = { id: 'w1' } as HardwareWalletEntry;
const INPUT: SendInput = { destination: 'bcrt1qto', amount: '15000', feeRate: 'normal' };
const REVIEW: SendReview = { destination: 'bcrt1qto', amount: 15000, fee: 141, feeRate: 1, change: 1 };
const ACCOUNT = { originKey: () => 'key' };
const SENT = { txid: 'a'.repeat(64) };
const coded = (code: string) => Object.assign(new Error(code), { code });

const signPsbt = jest.fn();
const device = { device: 'bitbox02', signer: { account: () => ACCOUNT, signPsbt } } as unknown as ConnectedDevice;
const close = jest.fn();
const devices = {
  ask: (held: ConnectedDevice, request: (signer: unknown) => unknown) => request(held.signer),
  close,
} as unknown as HardwareDevices;

let abort = new AbortController();
const send = {
  get ended() {
    return abort.signal;
  },
  end: jest.fn(),
  release: jest.fn(),
};

const props = {
  accountDevice: jest.fn(),
  loadWallet: jest.fn(),
  onEnded: jest.fn(),
  onSubmitted: jest.fn(),
  onDone: jest.fn(),
};

function show() {
  return render(<PasskeyHardwareSend session={SESSION} availableSats="200000" devices={devices} {...props} />);
}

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
  abort = new AbortController();
  send.end.mockImplementation(() => abort.abort());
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
    expect(mockDeviceSend).toHaveBeenCalledWith(SESSION, {
      account: ACCOUNT,
      signer: { signPsbt: expect.any(Function) },
    });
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
    expect(props.onEnded).not.toHaveBeenCalled();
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

  it('ends the payment with Back while the device shows it, and drops the connection with what it shows', async () => {
    mockSend.mockImplementation(
      () =>
        new Promise((_, reject) => abort.signal.addEventListener('abort', () => reject(coded('sign-check-refused')))),
    );
    show();
    const outcome = pay();
    await waitFor(() => expect(mockSend).toHaveBeenCalled());
    await act(async () => panel().signing?.onBack());
    await expect(outcome).resolves.toMatchObject({ code: 'sign-check-refused' });
    expect(send.end).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith(device);
    expect(props.onEnded).toHaveBeenCalledWith('text of sign-check-refused');
  });

  it('keeps no sentence of an ended payment that failed for its own reason', async () => {
    mockSend.mockImplementation(async () => {
      abort.abort();
      throw coded('submit-unknown');
    });
    show();
    await pay();
    expect(close).toHaveBeenCalledWith(device);
    expect(props.onEnded).not.toHaveBeenCalled();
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
    await pay();
    expect(send.release).toHaveBeenCalledTimes(1);
    unmount();
    expect(send.end).toHaveBeenCalledTimes(1);
    expect(send.release).toHaveBeenCalledTimes(2);
  });

  it('submits a kept payment again on the send that signed it, and reloads also after a failure', async () => {
    const kept = coded('submit-refused');
    mockSend.mockRejectedValue(kept);
    show();
    await pay();
    mockResubmit.mockResolvedValueOnce(SENT).mockRejectedValueOnce(kept);
    const reloads = props.onSubmitted.mock.calls.length;
    await expect(panel().resubmit?.(kept, INPUT, REVIEW)).resolves.toBe(SENT);
    await expect(panel().resubmit?.(kept, INPUT, REVIEW)).rejects.toBe(kept);
    expect(mockResubmit).toHaveBeenCalledWith(send, kept);
    expect(props.onSubmitted).toHaveBeenCalledTimes(reloads + 2);
  });
});
