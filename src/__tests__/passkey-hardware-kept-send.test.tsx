// What `/wallet/hardware` says of a payment that was being submitted when the internet was lost, with the page, its send
// view, the send panel and the send of the wallet client as they are. Only the package's BitcoinSend is replaced, by one
// that ends as the package does: before the submit at once, after its start with the submit's answer. A payment that may
// have been sent must be named before a second one can be entered.
const mockPrepare = jest.fn();
const mockSubmit = jest.fn();
const mockOutcome = jest.fn();
const mockConfirmAndSubmit = jest.fn();
// A payment of 141 vB at the rate wallet-api estimates when the request arrives.
const mockPreparedAt = (rate: number) => ({
  blockchain: 'Bitcoin',
  prepare: { prepareId: 'prep-1', expiresAt: '2030-01-01T00:00:00.000Z', psbt: 'psbt', txid: 'a'.repeat(64) },
  summary: {
    inputs: [{ amount: BigInt(100_000) }],
    outputs: [
      { address: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu', amount: BigInt(15_000) },
      { address: 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g', amount: BigInt(85_000 - 141 * rate), change: true },
    ],
    fee: BigInt(141 * rate),
  },
});
const mockPrepared = mockPreparedAt(1);
let mockRate: number | undefined;
// What a prepare waits for, as the connect of a device.
let mockPrepareWaits: Promise<void> | undefined;
let mockDeviceWaits = false;
// The send asks its signer, as the package does; the other cases need no device behind it.
let mockDeviceSigns = false;
const mockSignPsbt = jest.fn();
const mockClose = jest.fn();
let mockUnplug: () => void = () => undefined;
let mockOffered = 'on';
let mockDeviceAccounts = true;
let mockLive = 0;
let mockWalletApi: Record<string, unknown> = {};

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en',
    translate: (_namespace: string, text: string, values: Record<string, string | number> = {}) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => String(values[key] ?? match)),
  }),
}));
jest.mock('../contexts/layout.context', () => ({ useLayoutContext: () => undefined }));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: () => mockWalletApi }));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-wallet-features'),
  useWalletFeature: (name: string) => name === 'hardwareWallets' && mockDeviceAccounts,
  useWalletFeatureState: () => mockOffered,
}));
jest.mock('../components/home/wallet/passkey-live', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-live'),
  useLiveVersion: () => mockLive,
  usePasskeyLiveUpdates: () => undefined,
}));
jest.mock('@dfx.swiss/wallet', () => ({
  ...jest.requireActual('@dfx.swiss/wallet'),
  BitcoinSend: function BitcoinSend({ signer }: { signer: { signPsbt: (psbt: string) => Promise<unknown> } }) {
    let refuse!: (error: unknown) => void;
    const ended = new Promise((_, reject) => (refuse = reject));
    ended.catch(() => undefined);
    const self = {
      end: () => refuse(Object.assign(new Error('ended'), { code: 'sign-check-refused' })),
      cancel: async () => undefined,
      submit: (...args: unknown[]) => mockSubmit(...args),
      outcome: (...args: unknown[]) => mockOutcome(...args),
      confirmAndSubmit: (...args: unknown[]) => mockConfirmAndSubmit(...args),
      send: async (params: unknown, confirm: (prepared: unknown) => Promise<boolean>) => {
        mockPrepare(params);
        await mockPrepareWaits;
        const prepared = mockRate === undefined ? mockPrepared : mockPreparedAt(mockRate);
        if (!(await confirm(prepared))) throw Object.assign(new Error('declined'), { code: 'send-cancelled' });
        if (mockDeviceWaits) await ended;
        if (mockDeviceSigns) await Promise.race([ended, signer.signPsbt('psbt')]);
        return self.submit(prepared, { hex: '00', txid: 'a'.repeat(64) });
      },
    };
    return self;
  },
}));
jest.mock('../hardware/device-transport', () => ({
  ...jest.requireActual('../hardware/device-transport'),
  openDeviceTransport: async (_device: string, _transport: string, { onClose }: { onClose: () => void }) => {
    mockUnplug = onClose;
    return {
      account: () => ({
        originKey: () =>
          "[f23a9c01/84'/0'/0']xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V",
      }),
      signPsbt: (...args: unknown[]) => mockSignPsbt(...args),
    };
  },
  closeDeviceTransport: async (...args: unknown[]) => mockClose(...args),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { IDBDatabase, IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { deserialize, serialize } from 'node:v8';
import {
  PASSKEY_ERROR_NO_PAYMENT_RECORD,
  PASSKEY_ERROR_PREPARE_ENDED,
} from '../components/home/wallet/passkey-error-text';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import {
  HARDWARE_NOT_AVAILABLE,
  HARDWARE_OFFLINE,
  SEND_WITHDRAWN,
} from '../components/home/wallet/passkey-hardware-api';
import PasskeyHardwarePage from '../components/home/wallet/passkey-hardware-page';
import { CONFIRM_AGAIN } from '../components/home/wallet/passkey-hardware-send';
import { forgetPayments, keptPayments } from '../components/home/wallet/passkey-hardware-kept';
import { preloadSendGlass } from '../components/home/wallet/passkey-send-views';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  PAYMENT_MAY_HAVE_BEEN_SENT,
  PAYMENT_NOT_FINAL,
  PAYMENT_NOT_FINAL_HINT,
} from '../components/home/wallet/passkey-submit';
import { passwordDeviceStore } from '../components/home/wallet/wallet-client';
import { FeatureFlags } from '../config/feature-flags';
import { DEVICE_ERROR_TEXT, DeviceTransportError } from '../hardware/device-transport';

// The package's store copies what it keeps; jsdom has no structuredClone.
globalThis.structuredClone ??= (value) => deserialize(serialize(value));
// Nor has it IndexedDB, which Send needs. `fake-indexeddb` runs its steps with setImmediate; as microtasks they are done
// when `act` ends.
const setImmediate = (step: () => void) => void Promise.resolve().then(step);
const browser = globalThis as unknown as { indexedDB?: unknown };
Object.assign(browser, { indexedDB: new IDBFactory(), IDBKeyRange, setImmediate });

const TO = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const TXID = 'a'.repeat(64);
const REFUSED = 'wallet-api says why it refused the payment.';
const NOT_SIGNED = 'This payment can no longer be signed. Nothing was sent. Please start it again.';
const XPUB =
  'xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V';
const WALLET = {
  id: 'w1',
  kind: 'xpub',
  blockchains: ['Bitcoin'],
  watchOnly: true,
  spendableScriptTypes: ['wpkh'],
  syncState: 'synced',
  device: { bound: true },
  descriptor: `wpkh([f23a9c01/84h/0h/0h]${XPUB}/<0;1>/*)`,
  addresses: [{ blockchain: 'Bitcoin', address: TO, chain: 0, index: 0, syncing: false }],
};
const CHROME = {
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  hid: {},
  usb: {},
};
const open = (token = 'token'): OpenPasskey => ({ token, credentialId: 'AQID', bitcoinNetwork: 'mainnet' });
const failed = (code: string, extra: object = {}) =>
  Object.assign(new Error(code), { code, prepared: mockPrepared, signed: { hex: '00', txid: TXID }, ...extra });

// wallet-api's answer that it takes the payment never, and that it does not take it now.
const refusedForGood = () =>
  failed('submit-refused', { refusal: { code: 'TransactionMismatch', userMessage: REFUSED, retryable: false } });
const refusedForNow = () =>
  failed('submit-refused', { refusal: { code: 'PaymentUnresolved', userMessage: REFUSED, retryable: true } });

// wallet-api's answer to the question for the outcome of a payment it never received.
const NEVER_SENT = 'It was never sent.';
const neverSent = () =>
  Object.assign(new Error('PaymentNotSubmitted'), {
    code: 'PaymentNotSubmitted',
    userMessage: NEVER_SENT,
    retryable: false,
  });

type Submit = { sent: () => void; fails: (error: unknown) => void };

// The next submit answers when the case says so.
function submitWaits(): Submit {
  let resolve!: (value: unknown) => void;
  let reject!: (error: unknown) => void;
  mockSubmit.mockReturnValueOnce(
    new Promise((done, fail) => {
      resolve = done;
      reject = fail;
    }),
  );
  return { sent: () => resolve({ txid: TXID }), fails: (error) => reject(error) };
}

const flags = {
  data: FeatureFlags.walletDataCentral,
  fiat: FeatureFlags.walletFiatValues,
  btc: FeatureFlags.walletBtcAmount,
};

async function connection(online: boolean): Promise<void> {
  await act(async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: online });
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  });
}

const press = (name: string | RegExp) =>
  act(async () => fireEvent.click(screen.getAllByRole('button', { name }).at(-1) as HTMLElement));
// The glass design (walletGlassDesign) shows other screens of the same send panel; whatever holds for a payment holds in
// both designs.
let glass = false;
function inBothDesigns(name: string, cases: () => void): void {
  describe.each([
    ['without the glass design', false],
    ['in the glass design', true],
  ])(`${name}, %s`, (_design, on) => {
    beforeAll(async () => {
      glass = on;
      await preloadSendGlass();
    });
    cases();
  });
}
const tree = () => {
  const hardware = <PasskeyHardwarePage platform={CHROME} />;
  return glass ? (
    <GlassDesignContext.Provider value={{ current: new Set<string>() }}>{hardware}</GlassDesignContext.Provider>
  ) : (
    hardware
  );
};
const page = () => render(tree());

async function openAccount(): Promise<void> {
  const account = await screen.findByRole('button', { name: /Bitcoin account/ });
  await act(async () => fireEvent.click(account));
}

const form = () => screen.queryByRole('button', { name: 'Enter' }) ?? screen.queryByLabelText('Amount (sats)');

// From the empty form to the confirmed payment.
async function pay(): Promise<void> {
  await enterAddress();
  await confirmAmount();
}

async function enterAddress(): Promise<void> {
  if (glass) {
    await act(async () => fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: TO } }));
  } else {
    await press('Enter');
    const dialog = screen.getByRole('dialog', { name: 'Enter address' });
    fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: TO } });
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' })));
  }
}

async function review(): Promise<void> {
  fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
  await press(glass ? 'Continue to review' : 'Continue');
  await screen.findByRole('button', { name: 'Confirm and send' });
}

async function confirmAmount(): Promise<void> {
  await review();
  await press('Confirm and send');
}

beforeEach(async () => {
  jest.resetAllMocks();
  mockDeviceWaits = false;
  mockDeviceSigns = false;
  mockRate = undefined;
  mockPrepareWaits = undefined;
  mockOffered = 'on';
  mockDeviceAccounts = true;
  FeatureFlags.walletDataCentral = false;
  FeatureFlags.walletFiatValues = false;
  FeatureFlags.walletBtcAmount = false;
  mockWalletApi = {
    getWallets: async () => ({ items: [WALLET] }),
    getBitcoinAccount: async () => ({
      balance: { confirmed: 200_000, unconfirmed: 0, total: 200_000 },
      history: [],
      historyComplete: true,
    }),
    getBitcoinFees: async () => ({ rates: { fast: 9, normal: 4, slow: 1 } }),
  };
  await passwordDeviceStore().clear('hardware-kept-payment');
  // Also what the tab of the case before could not write back.
  await forgetPayments('w1');
  setOpenPasskey(open());
});

afterEach(async () => {
  await connection(true);
  await act(async () => setOpenPasskey(undefined));
});

afterAll(() => {
  FeatureFlags.walletDataCentral = flags.data;
  FeatureFlags.walletFiatValues = flags.fiat;
  FeatureFlags.walletBtcAmount = flags.btc;
});

// The next submit is refused for good: nothing was sent.
const refuses = () => mockSubmit.mockRejectedValueOnce(refusedForGood());

// wallet-api's account view once it holds the payment, or (`prepareId`) another one with the same transaction.
function listed(status = 'queued', prepareId = 'prep-1'): void {
  mockWalletApi.getBitcoinAccount = async () => ({
    balance: { confirmed: 0, unconfirmed: 184_859, total: 184_859 },
    history: [],
    historyComplete: true,
    outgoing: [{ txid: TXID, prepareId, status, amount: 15_000, fee: 141 }],
  });
}

inBothDesigns('a payment whose submit runs when the internet is lost', () => {
  const outcomes: [string, (submit: Submit) => void, string][] = [
    ['was sent', (submit) => submit.sent(), 'Payment sent'],
    ['may have been sent', (submit) => submit.fails(failed('submit-unknown')), PAYMENT_MAY_HAVE_BEEN_SENT],
    ['was refused', (submit) => submit.fails(refusedForGood()), REFUSED],
  ];

  beforeEach(async () => {
    page();
    await openAccount();
    await press('Send');
  });

  it.each(outcomes)('is shown without internet and after it, when it %s', async (_name, answer, text) => {
    const submit = submitWaits();
    await pay();
    await connection(false);
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeInTheDocument();
    expect(screen.queryByText(HARDWARE_OFFLINE)).not.toBeInTheDocument();
    await act(async () => answer(submit));
    expect(screen.getByText(text)).toBeInTheDocument();
    await connection(true);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText(NOT_SIGNED)).not.toBeInTheDocument();
    expect(form()).toBeNull();
  });

  it.each(outcomes)('is shown when the answer comes only after the internet is back: %s', async (_n, answer, text) => {
    const submit = submitWaits();
    await pay();
    await connection(false);
    await connection(true);
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeInTheDocument();
    await act(async () => answer(submit));
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(form()).toBeNull();
  });

  it('is submitted again with Try again, never prepared again', async () => {
    const submit = submitWaits();
    await pay();
    await connection(false);
    await act(async () => submit.fails(failed('submit-unknown')));
    await connection(true);
    mockSubmit.mockResolvedValueOnce({ txid: TXID });
    await press('Try again');
    expect(mockSubmit).toHaveBeenLastCalledWith(
      mockPrepared,
      { hex: '00', txid: TXID },
      expect.objectContaining({ outcomeUnknown: true }),
    );
    expect(await screen.findByText('Payment sent')).toBeInTheDocument();
  });

  it('is the only one that can be sent until its outcome is known: Back leads to no form', async () => {
    const submit = submitWaits();
    await pay();
    await connection(false);
    await act(async () => submit.fails(failed('submit-unknown')));
    await connection(true);
    expect(form()).toBeNull();
    await press('Back');
    expect(screen.getByRole('button', { name: 'Remove wallet' })).toBeInTheDocument();
    await press('Send');
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    expect(form()).toBeNull();
    mockSubmit.mockResolvedValueOnce({ txid: TXID });
    await press('Try again');
    expect(await screen.findByText('Payment sent')).toBeInTheDocument();
    expect(mockPrepare).toHaveBeenCalledTimes(1);
    // wallet-api took it. The next payment starts with the form once the network has it.
    await press('Done');
    await press('Send');
    expect(form()).toBeNull();
    await press('Back');
    listed('broadcast');
    await connection(false);
    await connection(true);
    await press('Send');
    expect(form()).not.toBeNull();
    expect(screen.queryByText(PAYMENT_MAY_HAVE_BEEN_SENT)).not.toBeInTheDocument();
  });

  it('leads with Done to the account that lists it, and holds the page no longer', async () => {
    const submit = submitWaits();
    await pay();
    await connection(false);
    await act(async () => submit.sent());
    listed();
    await connection(true);
    await press('Done');
    expect(await screen.findByText('Sent Bitcoin')).toBeInTheDocument();
    await connection(false);
    expect(screen.getByText(HARDWARE_OFFLINE)).toBeInTheDocument();
  });

  it.each(['loading', 'off'])('is shown as well when the page is %s at wallet-api meanwhile', async (offered) => {
    const submit = submitWaits();
    await pay();
    mockOffered = offered;
    await connection(false);
    await connection(true);
    await act(async () => submit.fails(failed('submit-unknown')));
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
  });

  it('gives the page up when it had not started: the offline view says that nothing was sent', async () => {
    mockDeviceWaits = true;
    await pay();
    await connection(false);
    expect(screen.getByText(NOT_SIGNED)).toBeInTheDocument();
    expect(screen.getByText(HARDWARE_OFFLINE)).toBeInTheDocument();
    expect(mockSubmit).not.toHaveBeenCalled();
    await connection(true);
    expect(screen.queryByText(NOT_SIGNED)).not.toBeInTheDocument();
    expect(form()).not.toBeNull();
  });
});

// A newer answer of wallet-api no longer lets the account send: nothing more reaches the device, and a payment that was
// submitted keeps its outcome.
inBothDesigns('an account that can send no more', () => {
  let view: ReturnType<typeof page>;

  beforeEach(async () => {
    view = page();
    await openAccount();
    await press('Send');
  });

  const withdrawals: [string, () => void][] = [
    ['its key is not confirmed', () => list({ device: { bound: false } })],
    ['none of its coins can be spent', () => list({ spendableScriptTypes: [] })],
    ['wallet-api offers no device accounts', () => (mockDeviceAccounts = false)],
  ];
  function list(patch: object): void {
    mockWalletApi.getWallets = async () => ({ items: [{ ...WALLET, ...patch }] });
  }
  async function newer(withdraw: () => void): Promise<void> {
    withdraw();
    mockLive += 1;
    await act(async () => view.rerender(tree()));
  }
  const overview = () => screen.queryByRole('button', { name: 'Remove wallet' });

  it.each(withdrawals)('closes the form when %s', async (_name, withdraw) => {
    await newer(withdraw);
    expect(form()).toBeNull();
    expect(overview()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
  });

  it.each(withdrawals)('closes the review, and nothing of it can be confirmed, when %s', async (_name, withdraw) => {
    await enterAddress();
    await review();
    await newer(withdraw);
    expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();
    expect(overview()).toBeInTheDocument();
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it.each(withdrawals)('ends the payment the device shows when %s, and says that nothing was sent', async (_n, end) => {
    mockDeviceWaits = true;
    await pay();
    await newer(end);
    expect(screen.getByRole('alert')).toHaveTextContent(SEND_WITHDRAWN);
    expect(overview()).toBeInTheDocument();
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it.each(withdrawals)('keeps a payment on the screen that is being submitted when %s', async (_name, withdraw) => {
    const submit = submitWaits();
    await pay();
    await newer(withdraw);
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeInTheDocument();
    await act(async () => submit.fails(failed('submit-unknown')));
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    // The same signed payment goes again: that asks no device.
    mockSubmit.mockResolvedValueOnce({ txid: TXID });
    await press('Try again');
    expect(await screen.findByText('Payment sent')).toBeInTheDocument();
    expect(screen.queryByText(SEND_WITHDRAWN)).not.toBeInTheDocument();
    await press('Done');
    expect(overview()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
  });

  it.each(withdrawals)('leads from the outcome to the overview, never to the form, when %s', async (_n, withdraw) => {
    mockSubmit.mockRejectedValueOnce(failed('submit-unknown'));
    await pay();
    await newer(withdraw);
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    await press('Back');
    expect(form()).toBeNull();
    expect(overview()).toBeInTheDocument();
  });
});

// Another session removed the account. Whoever loses the outcome of a submitted payment may pay twice, so its view stays;
// the BitBox02 of the account is closed in every case.
inBothDesigns('a payment whose account the wallet list names no more', () => {
  let view: ReturnType<typeof page>;

  beforeEach(async () => {
    view = page();
    await openAccount();
    await press('Send');
  });

  async function removed(): Promise<void> {
    mockWalletApi.getWallets = async () => ({ items: [] });
    mockLive += 1;
    await act(async () => view.rerender(tree()));
  }
  const selection = () => screen.queryByRole('heading', { name: 'Choose your hardware wallet' });

  it.each<[string, string, (submit: Submit) => void, string]>([
    ['was sent', 'Done', (submit) => submit.sent(), 'Payment sent'],
    ['may have been sent', 'Back', (submit) => submit.fails(failed('submit-unknown')), PAYMENT_MAY_HAVE_BEEN_SENT],
    ['was refused', 'Back', (submit) => submit.fails(refusedForGood()), REFUSED],
  ])('keeps its view during the submit until it was seen that it %s', async (_name, leave, answer, text) => {
    const submit = submitWaits();
    await pay();
    await removed();
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeInTheDocument();
    await act(async () => answer(submit));
    expect(screen.getByText(text)).toBeInTheDocument();
    await removed();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText(SEND_WITHDRAWN)).not.toBeInTheDocument();
    await press(leave);
    expect(selection()).toBeInTheDocument();
    expect(form()).toBeNull();
  });

  it('keeps its unknown outcome when the account goes after the answer, and submits the same payment again', async () => {
    mockSubmit.mockRejectedValueOnce(failed('submit-unknown'));
    await pay();
    await removed();
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    await connection(false);
    await connection(true);
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    mockSubmit.mockResolvedValueOnce({ txid: TXID });
    await press('Try again');
    expect(await screen.findByText('Payment sent')).toBeInTheDocument();
    expect(mockPrepare).toHaveBeenCalledTimes(1);
    await press('Done');
    expect(selection()).toBeInTheDocument();
  });

  it('ends before its submit, also while the BitBox02 shows it, and says that nothing was sent', async () => {
    mockDeviceSigns = true;
    let fails!: (error: unknown) => void;
    mockSignPsbt.mockReturnValueOnce(new Promise((_, reject) => (fails = reject)));
    mockClose.mockImplementation(() => fails(new DeviceTransportError('failed', 'closed')));
    await pay();
    await removed();
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(selection()).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(SEND_WITHDRAWN);
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('ends with its review, which can be confirmed no more', async () => {
    await enterAddress();
    await review();
    await removed();
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(selection()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();
    expect(mockSubmit).not.toHaveBeenCalled();
  });
});

// The page holds the view for an outcome that is still to be seen, and for nothing else: the form shows the balance.
inBothDesigns('the page once the outcome of a payment was seen', () => {
  let view: ReturnType<typeof page>;

  beforeEach(async () => {
    view = page();
    await openAccount();
    await press('Send');
  });

  const losses: [string, string, () => Promise<void>][] = [
    ['the internet is lost', HARDWARE_OFFLINE, () => connection(false)],
    [
      'wallet-api stops offering the page',
      HARDWARE_NOT_AVAILABLE,
      async () => {
        mockOffered = 'off';
        await act(async () => view.rerender(tree()));
      },
    ],
  ];

  async function unknown(): Promise<void> {
    mockSubmit.mockRejectedValueOnce(failed('submit-unknown'));
    await pay();
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
  }

  const pageBack = () => act(async () => fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[0]));
  const ways: [string, () => Promise<void>][] = [
    [
      'Back from an unknown outcome',
      async () => {
        await unknown();
        await press('Back');
      },
    ],
    [
      'the Back of the page from an unknown outcome',
      async () => {
        await unknown();
        await pageBack();
      },
    ],
    [
      'Back from a refusal',
      async () => {
        refuses();
        await pay();
        await press('Back');
      },
    ],
    [
      'Back after Try again was refused',
      async () => {
        await unknown();
        refuses();
        await press('Try again');
        await press('Back');
      },
    ],
    [
      'Back to the form and on to the recipient',
      async () => {
        refuses();
        await pay();
        await press('Back');
        await pageBack();
      },
    ],
    [
      'Done',
      async () => {
        mockSubmit.mockResolvedValueOnce({ txid: TXID });
        await pay();
        await press('Done');
      },
    ],
    [
      'a new payment that is not confirmed yet',
      async () => {
        refuses();
        await pay();
        await press('Back');
        await review();
      },
    ],
    [
      'an error before the submit',
      async () => {
        mockSubmit.mockRejectedValueOnce(new Error('the device did not sign'));
        await pay();
      },
    ],
    [
      'a wallet list that named the account no more, and then again',
      async () => {
        const answer = submitWaits();
        await pay();
        const { getWallets } = mockWalletApi;
        mockWalletApi.getWallets = async () => ({ items: [] });
        await act(async () => answer.fails(failed('submit-unknown')));
        expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
        await press('Back');
        await screen.findByRole('heading', { name: 'Choose your hardware wallet' });
        mockWalletApi.getWallets = getWallets;
        mockLive += 1;
        await act(async () => view.rerender(tree()));
        expect(screen.getByRole('button', { name: /Bitcoin account/ })).toBeInTheDocument();
        expect(form()).toBeNull();
      },
    ],
  ];

  it.each(ways.flatMap(([way, leave]) => losses.map(([loss, line, lose]) => ({ way, leave, loss, line, lose }))))(
    'shows no form and no balance when $loss after $way',
    async ({ leave, line, lose }) => {
      await leave();
      expect(screen.queryByText(line)).not.toBeInTheDocument();
      await lose();
      expect(screen.getByText(line)).toBeInTheDocument();
      expect(form()).toBeNull();
      expect(screen.queryByTestId('hardware-balance')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-send-review')).not.toBeInTheDocument();
    },
  );

  it.each(losses)('goes from the outcome to its own line with Back when %s before', async (_name, line, lose) => {
    await unknown();
    await lose();
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    await press('Back');
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(form()).toBeNull();
  });

  it.each(losses)('keeps the outcome of the next payment as well when %s', async (_name, line, lose) => {
    refuses();
    await pay();
    await press('Back');
    const second = submitWaits();
    await confirmAmount();
    await lose();
    expect(screen.queryByText(line)).not.toBeInTheDocument();
    await act(async () => second.sent());
    expect(screen.getByText('Payment sent')).toBeInTheDocument();
    await press('Done');
    expect(screen.getByText(line)).toBeInTheDocument();
  });

  it.each(losses)('keeps the outcome of Try again when %s while it runs', async (_name, _line, lose) => {
    await unknown();
    const repeated = submitWaits();
    await press('Try again');
    await lose();
    // Back cannot leave a submit that has started.
    await press('Back');
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeInTheDocument();
    await act(async () => repeated.fails(failed('submit-unknown')));
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
  });

  // The view is kept, never the device (HW-1): the outcome and Try again need none, and the next payment connects again.
  it.each(losses)(
    'closes the BitBox02 at once when %s during the submit, and keeps the outcome',
    async (_n, _l, lose) => {
      const submit = submitWaits();
      await pay();
      expect(mockClose).not.toHaveBeenCalled();
      await lose();
      expect(mockClose).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Sending…' })).toBeInTheDocument();
      await act(async () => submit.fails(failed('submit-unknown')));
      expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
      mockSubmit.mockResolvedValueOnce({ txid: TXID });
      await press('Try again');
      expect(await screen.findByText('Payment sent')).toBeInTheDocument();
      expect(mockClose).toHaveBeenCalledTimes(1);
    },
  );

  it.each(losses)(
    'closes the BitBox02 at once when %s after the answer, and keeps the outcome',
    async (_n, _l, lose) => {
      await unknown();
      expect(mockClose).not.toHaveBeenCalled();
      await lose();
      expect(mockClose).toHaveBeenCalledTimes(1);
      expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    },
  );

  it.each(losses)('says that nothing was sent when %s while the BitBox02 shows the payment', async (_n, _l, lose) => {
    mockDeviceSigns = true;
    let fails!: (error: unknown) => void;
    mockSignPsbt.mockReturnValueOnce(new Promise((_, reject) => (fails = reject)));
    // The closed device fails the request it still shows.
    mockClose.mockImplementation(() => fails(new DeviceTransportError('failed', 'closed')));
    await pay();
    await lose();
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent(/Nothing was sent\./);
    expect(screen.queryByText(DEVICE_ERROR_TEXT.failed)).not.toBeInTheDocument();
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('holds nothing but the payment in the next session, whose line without internet is its own', async () => {
    await unknown();
    await act(async () => setOpenPasskey(undefined));
    await act(async () => setOpenPasskey(open('next')));
    await openAccount();
    await press('Send');
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    expect(form()).toBeNull();
    await connection(false);
    expect(screen.getByText(HARDWARE_OFFLINE)).toBeInTheDocument();
  });
});

// The view goes with its session and with the tab; the signed payment stays on the device until its outcome is known.
inBothDesigns('a payment whose submit runs when its view is lost', () => {
  const losses: [string, (view: ReturnType<typeof page>) => Promise<void>][] = [
    [
      'another session takes over',
      async () => {
        await act(async () => setOpenPasskey(open('other')));
      },
    ],
    [
      'the wallet is locked and opened again',
      async () => {
        await act(async () => setOpenPasskey(undefined));
        await act(async () => setOpenPasskey(open('again')));
      },
    ],
    [
      'the page is loaded again',
      async (view) => {
        view.unmount();
        page();
      },
    ],
  ];

  it.each(losses)('is listed by the account, the only way to Send, when %s', async (_name, lose) => {
    const view = page();
    await openAccount();
    await press('Send');
    const submit = submitWaits();
    await pay();
    listed();
    await lose(view);
    await act(async () => submit.sent());
    expect(screen.getByRole('heading', { name: 'Choose your hardware wallet' })).toBeInTheDocument();
    expect(screen.queryByText('Payment sent')).not.toBeInTheDocument();
    expect(form()).toBeNull();
    await openAccount();
    expect(await screen.findByText('Sent Bitcoin')).toBeInTheDocument();
  });

  // The order of events that could pay twice: signed, submitted, no answer, the view lost, Send opened again.
  it.each(losses)('is the only one Send offers when its answer never came and %s', async (_name, lose) => {
    const view = page();
    await openAccount();
    await press('Send');
    const submit = submitWaits();
    await pay();
    // The record is there before the answer: a closed tab hears of none.
    expect((await keptPayments('w1'))[0]).toMatchObject({
      prepared: { blockchain: 'Bitcoin', prepare: { prepareId: 'prep-1' } },
      signed: { hex: '00', txid: TXID },
      input: { destination: TO, amount: '15000' },
    });
    await lose(view);
    await act(async () => submit.fails(failed('submit-unknown')));
    await openAccount();
    await press('Send');
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    expect(form()).toBeNull();

    mockSubmit.mockRejectedValueOnce(failed('submit-unknown'));
    await press('Try again');
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    mockSubmit.mockResolvedValueOnce({ txid: TXID, alreadySubmitted: true });
    await press('Try again');
    expect(mockSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ prepare: expect.objectContaining({ prepareId: 'prep-1', psbt: 'psbt' }) }),
      { hex: '00', txid: TXID },
      { outcomeUnknown: true },
    );
    expect(await screen.findByText('Payment sent')).toBeInTheDocument();
    expect(mockPrepare).toHaveBeenCalledTimes(1);
    // That wallet-api took it is no end: the network can still refuse it.
    expect(await keptPayments('w1')).toHaveLength(1);
  });

  // What the account says of it when the page is loaded again, whether Send then shows the form, and what is kept.
  it.each([
    ['queued', 'Waiting for confirmation', 1],
    ['broadcast', undefined, 1],
    ['confirmed', undefined, 0],
    ['replaced', undefined, 0],
    ['rejected', PAYMENT_NOT_FINAL, 1],
    ['failed', PAYMENT_NOT_FINAL, 1],
    ['prepared', PAYMENT_MAY_HAVE_BEEN_SENT, 1],
  ])('is followed after a reload while wallet-api lists it as %s', async (status, text, kept) => {
    const view = page();
    await openAccount();
    await press('Send');
    submitWaits();
    await pay();
    listed(status);
    view.unmount();
    page();
    await openAccount();
    await press('Send');
    if (text === undefined) {
      expect(form()).not.toBeNull();
    } else {
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(form()).toBeNull();
    }
    expect(await keptPayments('w1')).toHaveLength(kept);
  });

  // An earlier payment of the same coins to the same recipient has the same transaction.
  it.each(['rejected', 'failed'])('is not resolved by an earlier %s one with its transaction', async (status) => {
    const view = page();
    await openAccount();
    await press('Send');
    submitWaits();
    await pay();
    listed(status, 'prep-0');
    view.unmount();
    page();
    await openAccount();
    await press('Send');
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(form()).toBeNull();
    expect(await keptPayments('w1')).toHaveLength(1);
  });

  it('waits for the account before it opens on a payment', async () => {
    const view = page();
    await openAccount();
    await press('Send');
    submitWaits();
    await pay();
    listed('broadcast');
    const answer = mockWalletApi.getBitcoinAccount as () => Promise<unknown>;
    let ready!: () => void;
    const waits = new Promise<void>((resolve) => (ready = resolve));
    mockWalletApi.getBitcoinAccount = async () => waits.then(answer);
    view.unmount();
    page();
    await openAccount();
    await press('Send');
    expect(screen.getByTestId('hardware-send-opening')).toHaveTextContent('Loading…');
    await act(async () => ready());
    expect(form()).not.toBeNull();
  });

  it('is over when wallet-api answers the next submit that it is in a block', async () => {
    page();
    await openAccount();
    await press('Send');
    mockSubmit.mockRejectedValueOnce(failed('submit-unknown'));
    await pay();
    mockSubmit.mockResolvedValueOnce({ txid: TXID, status: 'confirmed', alreadySubmitted: true });
    await press('Try again');
    expect(await screen.findByText('Payment sent')).toBeInTheDocument();
    expect(await keptPayments('w1')).toEqual([]);
  });

  it('is submitted only when the device could keep it', async () => {
    page();
    await openAccount();
    await press('Send');
    await enterAddress();
    await review();
    const transaction = jest.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
      throw new Error('no space');
    });
    await press('Confirm and send');
    expect(transaction).toHaveBeenCalled();
    transaction.mockRestore();
    expect(screen.getByText('The payment was not sent. Please start it again.')).toBeInTheDocument();
    expect(mockSubmit).not.toHaveBeenCalled();
    // It never was in the record, so nothing can have been sent: the form comes back.
    await press('Back');
    expect(form()).not.toBeNull();
    expect(mockOutcome).not.toHaveBeenCalled();
    expect(await keptPayments('w1')).toEqual([]);
  });

  it('is not even prepared in a browser without IndexedDB: Send shows a sentence and no form', async () => {
    mockDeviceSigns = true;
    page();
    await openAccount();
    const { indexedDB } = browser;
    delete browser.indexedDB;
    try {
      await press('Send');
      expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_NO_PAYMENT_RECORD);
      expect(form()).toBeNull();
      expect(mockPrepare).not.toHaveBeenCalled();
      expect(mockSignPsbt).not.toHaveBeenCalled();
      expect(mockSubmit).not.toHaveBeenCalled();
    } finally {
      browser.indexedDB = indexedDB;
    }
  });

  it('shows no form while the device cannot say whether one is open', async () => {
    page();
    await openAccount();
    const get = jest.spyOn(passwordDeviceStore(), 'get').mockRejectedValue(new Error('no store'));
    await press('Send');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(form()).toBeNull();
    get.mockRestore();
  });

  it('holds off one of another tab that was opened before', async () => {
    page();
    await openAccount();
    await press('Send');
    await enterAddress();
    await passwordDeviceStore().set('hardware-kept-payment', 'w1', [
      { prepared: { prepare: { prepareId: 'prep-2' } }, signed: { hex: '01', txid: 'b'.repeat(64) } },
    ]);
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
    await press(glass ? 'Continue to review' : 'Continue');
    expect(screen.getByText(/Another payment from your account is still being sent/)).toBeInTheDocument();
    expect(mockPrepare).not.toHaveBeenCalled();
  });
});

// Two pages over the same store are two tabs. The first one submits a payment and waits; the second one opens Send
// meanwhile, on the same payment. `press` reaches the page that was opened last.
inBothDesigns('a payment that two tabs hold', () => {
  let first: ReturnType<typeof page>;
  let second: ReturnType<typeof page>;
  let submit: Submit;

  beforeEach(async () => {
    first = page();
    await openAccount();
    await press('Send');
    submit = submitWaits();
    await pay();
    second = page();
    await openAccount();
    await press('Send');
    expect(within(second.container).getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
  });

  const kept = async () => (await keptPayments('w1')).map(({ prepared }) => prepared.prepare.prepareId);
  const mayBeSent = (tab: ReturnType<typeof page>) => within(tab.container).queryByText(PAYMENT_MAY_HAVE_BEEN_SENT);
  const refused = () => act(async () => submit.fails(refusedForNow()));

  it('is not submitted from the second one once the first was refused: wallet-api is asked for its end', async () => {
    await act(async () => submit.fails(refusedForNow()));
    expect(within(first.container).getByText(REFUSED)).toBeInTheDocument();
    expect(await kept()).toEqual([]);
    mockOutcome.mockRejectedValueOnce(neverSent());
    await press('Try again');
    expect(within(second.container).getByText(NEVER_SENT)).toBeInTheDocument();
    expect(mockOutcome).toHaveBeenCalledWith('prep-1');
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });

  it('stays open in the second one while wallet-api does not say how it ended', async () => {
    await act(async () => submit.fails(refusedForNow()));
    mockOutcome.mockRejectedValueOnce(new Error('network'));
    await press('Try again');
    expect(mayBeSent(second)).toBeInTheDocument();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    // Until then it is the only payment Send shows, and it is never submitted from there.
    await press('Back');
    await press('Send');
    expect(mayBeSent(second)).toBeInTheDocument();
    mockOutcome.mockRejectedValueOnce(neverSent());
    await press('Try again');
    expect(within(second.container).getByText(NEVER_SENT)).toBeInTheDocument();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(await kept()).toEqual([]);
  });

  // The second tab submits it again, sees it in a block, which removes the record, and is closed. Only then the first one
  // hears that its own submit was refused.
  describe('and that the second one saw in a block before the first one is refused', () => {
    let silent: unknown;

    beforeEach(async () => {
      silent = mockWalletApi.getBitcoinAccount;
      const again = submitWaits();
      await press('Try again');
      listed('confirmed');
      await act(async () => again.sent());
      expect(await kept()).toEqual([]);
      second.unmount();
    });

    afterEach(() => {
      expect(screen.queryByText(REFUSED)).not.toBeInTheDocument();
      expect(mockSubmit).toHaveBeenCalledTimes(2);
      expect(mockPrepare).toHaveBeenCalledTimes(1);
    });

    it('was sent when wallet-api says so', async () => {
      mockWalletApi.getBitcoinAccount = silent;
      mockOutcome.mockResolvedValueOnce({ txid: TXID, status: 'confirmed' });
      await refused();
      expect(screen.getByText('Payment sent')).toBeInTheDocument();
      expect(await kept()).toEqual([]);
    });

    it('was sent when the account lists it', async () => {
      mockOutcome.mockRejectedValueOnce(new Error('network'));
      await refused();
      expect(screen.getByText('Payment sent')).toBeInTheDocument();
      expect(await kept()).toEqual([]);
    });

    it('stays open and the only one Send shows until wallet-api says so', async () => {
      mockWalletApi.getBitcoinAccount = silent;
      mockOutcome.mockRejectedValueOnce(new Error('network'));
      await refused();
      expect(mayBeSent(first)).toBeInTheDocument();
      await press('Back');
      expect(form()).toBeNull();
      await press('Send');
      expect(mayBeSent(first)).toBeInTheDocument();
      expect(form()).toBeNull();
      mockOutcome.mockResolvedValueOnce({ txid: TXID, status: 'confirmed' });
      await press('Try again');
      expect(screen.getByText('Payment sent')).toBeInTheDocument();
      expect(await kept()).toEqual([]);
    });
  });

  // The first tab is refused while the device cannot change its record: that says nothing of the other tab.
  describe.each<[string, () => () => void]>([
    [
      'opened',
      () => {
        const { indexedDB } = browser;
        browser.indexedDB = {
          open: () => {
            const request = { error: new Error('denied'), onerror: () => undefined };
            void Promise.resolve().then(() => request.onerror());
            return request;
          },
        };
        return () => void (browser.indexedDB = indexedDB);
      },
    ],
    [
      'read',
      () => {
        const transaction = jest.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
          throw new Error('no store');
        });
        return () => transaction.mockRestore();
      },
    ],
  ])('and whose record cannot be %s when the first one is refused', (_name, breaks) => {
    async function refusedWithoutStore(outcome: Error): Promise<void> {
      second.unmount();
      mockOutcome.mockRejectedValueOnce(outcome);
      const repair = breaks();
      try {
        await refused();
      } finally {
        repair();
      }
      expect(mockOutcome).toHaveBeenCalledWith('prep-1');
    }

    it('stays open while wallet-api does not say how it ended', async () => {
      await refusedWithoutStore(new Error('network'));
      expect(mayBeSent(first)).toBeInTheDocument();
      await press('Back');
      await press('Send');
      expect(mayBeSent(first)).toBeInTheDocument();
      expect(form()).toBeNull();
      expect(await kept()).toEqual(['prep-1']);
      expect(mockPrepare).toHaveBeenCalledTimes(1);
    });

    it('is over when wallet-api never took it', async () => {
      await refusedWithoutStore(neverSent());
      expect(within(first.container).getByText(NEVER_SENT)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });
  });

  // The second tab submits it again, and the answer to that is lost; the first one is refused before or after that, or
  // once the second tab is closed.
  it.each<[string, (lost: () => Promise<void>, close: () => void) => Promise<void>]>([
    [
      'before the answer to the second is lost',
      async (lost, close) => {
        await refused();
        await lost();
        close();
      },
    ],
    [
      'after the answer to the second was lost',
      async (lost, close) => {
        await lost();
        await refused();
        close();
      },
    ],
    [
      'after the second was closed without an answer',
      async (_lost, close) => {
        close();
        await refused();
      },
    ],
  ])('is not lost when the first one is refused %s', async (_name, happen) => {
    const again = submitWaits();
    await press('Try again');
    await happen(
      async () => {
        await act(async () => again.fails(failed('submit-unknown')));
        expect(mayBeSent(second)).toBeInTheDocument();
      },
      () => second.unmount(),
    );
    // The first tab knows that the other one may have sent it: no new payment from there.
    expect(mayBeSent(first)).toBeInTheDocument();
    expect(form()).toBeNull();
    expect(await kept()).toEqual(['prep-1']);

    page();
    await openAccount();
    await press('Send');
    expect(form()).toBeNull();
    mockSubmit.mockResolvedValueOnce({ txid: TXID });
    await press('Try again');
    expect(mockSubmit).toHaveBeenCalledTimes(3);
    expect(mockSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ prepare: expect.objectContaining({ prepareId: 'prep-1' }) }),
      { hex: '00', txid: TXID },
      { outcomeUnknown: true },
    );
    expect(mockPrepare).toHaveBeenCalledTimes(1);
  });

  it('is not submitted again while the device cannot read its record', async () => {
    const transaction = jest.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
      throw new Error('no store');
    });
    await press('Try again');
    expect(transaction).toHaveBeenCalled();
    transaction.mockRestore();
    expect(mayBeSent(second)).toBeInTheDocument();
    expect(mockOutcome).not.toHaveBeenCalled();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });
});

// A final refusal that does not say that wallet-api never took the payment: every further submit meets it again, so the
// outcome is asked.
inBothDesigns('a payment whose submit is refused for good for another reason', () => {
  const refusal = { code: 'InputAlreadySpent', userMessage: REFUSED, retryable: false };
  const refuse = () => mockSubmit.mockRejectedValueOnce(failed('submit-refused', { refusal }));

  beforeEach(async () => {
    page();
    await openAccount();
    await press('Send');
    refuse();
  });

  it('was sent when wallet-api has it', async () => {
    mockOutcome.mockResolvedValueOnce({ txid: TXID, status: 'queued' });
    await pay();
    expect(screen.getByText('Payment sent')).toBeInTheDocument();
    expect(mockOutcome).toHaveBeenCalledWith('prep-1');
    expect(await keptPayments('w1')).toHaveLength(1);
  });

  it('is refused when wallet-api never took it, and the form comes back', async () => {
    mockOutcome.mockRejectedValueOnce(neverSent());
    await pay();
    expect(screen.getByText(REFUSED)).toBeInTheDocument();
    expect(await keptPayments('w1')).toEqual([]);
    await press('Back');
    expect(form()).not.toBeNull();
  });

  it('stays open until wallet-api says how it ended, also after Try again is refused like that', async () => {
    mockOutcome.mockRejectedValueOnce(new Error('network'));
    await pay();
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    await press('Back');
    await press('Send');
    expect(form()).toBeNull();
    refuse();
    mockOutcome.mockRejectedValueOnce(neverSent());
    await press('Try again');
    expect(screen.getByText(REFUSED)).toBeInTheDocument();
    expect(await keptPayments('w1')).toEqual([]);
    await press('Back');
    expect(form()).not.toBeNull();
    expect(mockPrepare).toHaveBeenCalledTimes(1);
  });
});

// Send follows the submitted transaction in the account wallet-api answers.
inBothDesigns('a submitted payment that the account lists', () => {
  let view: ReturnType<typeof page>;
  beforeEach(async () => {
    view = page();
    await openAccount();
    await press('Send');
  });
  async function update(status: string): Promise<void> {
    listed(status);
    mockLive += 1;
    await act(async () => view.rerender(tree()));
  }

  it('waits until wallet-api says that it is confirmed', async () => {
    mockSubmit.mockResolvedValueOnce({ txid: TXID });
    await pay();
    await update('queued');
    expect(screen.getByText('Waiting for confirmation')).toBeInTheDocument();
    await update('confirmed');
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    expect(screen.queryByText('Waiting for confirmation')).not.toBeInTheDocument();
  });

  it.each(['rejected', 'failed'])(
    'is open and not over once it is %s: it is followed, and no other one can be entered',
    async (status) => {
      mockSubmit.mockResolvedValueOnce({ txid: TXID });
      await pay();
      expect(screen.getByText('Payment sent')).toBeInTheDocument();
      await update(status);
      expect(screen.getByText(PAYMENT_NOT_FINAL)).toBeInTheDocument();
      expect(screen.queryByText('Payment sent')).not.toBeInTheDocument();
      expect(screen.getByText(PAYMENT_NOT_FINAL_HINT)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      await press('Done');
      expect(form()).toBeNull();
      await press('Send');
      expect(screen.getByText(PAYMENT_NOT_FINAL)).toBeInTheDocument();
      expect(form()).toBeNull();
      // A block holds it after all.
      await update('confirmed');
      expect(screen.getByText('Payment sent')).toBeInTheDocument();
      expect(screen.getByText('Confirmed')).toBeInTheDocument();
      await press('Done');
      await press('Send');
      expect(form()).not.toBeNull();
      expect(mockPrepare).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['BroadcastRejected', 'BroadcastFailed'])(
    'is open as well when the answer to its submit is %s',
    async (code) => {
      const refusal = { code, userMessage: REFUSED, retryable: false };
      mockSubmit.mockRejectedValueOnce(failed('submit-refused', { refusal }));
      await pay();
      expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
      mockSubmit.mockRejectedValueOnce(failed('submit-refused', { refusal }));
      await press('Try again');
      expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
      await press('Back');
      expect(form()).toBeNull();
      await press('Send');
      expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
      expect(mockPrepare).toHaveBeenCalledTimes(1);
    },
  );

  it('holds the next payment off when the network refuses it while the form is open', async () => {
    mockSubmit.mockResolvedValueOnce({ txid: TXID });
    await pay();
    await update('broadcast');
    await press('Done');
    await press('Send');
    await enterAddress();
    await update('rejected');
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
    await press(glass ? 'Continue to review' : 'Continue');
    expect(screen.getByText(/Another payment from your account is still being sent/)).toBeInTheDocument();
    expect(mockPrepare).toHaveBeenCalledTimes(1);
  });

  it('was sent when its submit had no answer', async () => {
    mockSubmit.mockRejectedValueOnce(failed('submit-unknown'));
    await pay();
    await update('prepared');
    expect(screen.getByText(PAYMENT_MAY_HAVE_BEEN_SENT)).toBeInTheDocument();
    await update('broadcast');
    expect(screen.getByText('Payment sent')).toBeInTheDocument();
    await press('Done');
    await press('Send');
    expect(form()).not.toBeNull();
  });
});

// The review stays without its BitBox02; the confirmed payment then asks nothing of it and says why.
inBothDesigns('a payment whose BitBox02 is unplugged during the review', () => {
  it('says that the device did not answer, and signs and submits nothing', async () => {
    mockDeviceSigns = true;
    page();
    await openAccount();
    await press('Send');
    await enterAddress();
    await review();
    act(() => mockUnplug());
    await press('Confirm and send');
    expect(screen.getByText(DEVICE_ERROR_TEXT.failed)).toBeInTheDocument();
    expect(screen.queryByText(/Something went wrong/)).not.toBeInTheDocument();
    expect(mockSignPsbt).not.toHaveBeenCalled();
    expect(mockSubmit).not.toHaveBeenCalled();
  });
});

// wallet-api's estimates move on with every live update, the prepared payment does not.
inBothDesigns('a prepared payment whose fee estimate changes', () => {
  it('shows the rate it pays when the estimates moved while the BitBox02 was not ready yet', async () => {
    const view = page();
    await openAccount();
    await press('Send');
    await enterAddress();
    let ready!: () => void;
    mockPrepareWaits = new Promise((resolve) => (ready = resolve));
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
    await press(glass ? 'Continue to review' : 'Continue');
    mockRate = 2;
    mockWalletApi.getBitcoinFees = async () => ({ rates: { fast: 2, normal: 1, slow: 1 } });
    mockLive += 1;
    await act(async () => view.rerender(tree()));
    await act(async () => ready());
    expect(await screen.findByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    expect(screen.getByRole('button', { name: /^Fast/ })).toHaveTextContent('2 sat/vB');
    expect(screen.queryByTestId('passkey-send-fee-changed')).not.toBeInTheDocument();
  });

  it('keeps the rate it was prepared at, and prepares a new one for a new review when that option is chosen', async () => {
    mockRate = 9;
    const view = page();
    await openAccount();
    await press('Send');
    await enterAddress();
    await review();
    const fast = () => screen.getByRole('button', { name: /^Fast/ });
    expect(fast()).toHaveTextContent('9 sat/vB');
    mockRate = 2;
    mockWalletApi.getBitcoinFees = async () => ({ rates: { fast: 2, normal: 1, slow: 1 } });
    mockLive += 1;
    await act(async () => view.rerender(tree()));
    expect(fast()).toHaveTextContent('9 sat/vB');
    expect(fast()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('passkey-send-fee-changed')).toBeInTheDocument();
    expect(mockPrepare).toHaveBeenCalledTimes(1);

    await press(/^Fast/);
    expect(mockPrepare).toHaveBeenCalledTimes(2);
    expect(mockPrepare).toHaveBeenLastCalledWith(expect.objectContaining({ feeRate: 'fast' }));
    expect(fast()).toHaveTextContent('2 sat/vB');
    expect(screen.queryByTestId('passkey-send-fee-changed')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    expect(mockSubmit).not.toHaveBeenCalled();
  });
});

// wallet-api has no event for its fees: they are read when Send opens, before the prepare and before the signature.
inBothDesigns('a fee estimate that changes without an event', () => {
  it('is read before the signature: a new one is shown before the amounts are confirmed', async () => {
    mockRate = 9;
    page();
    await openAccount();
    await press('Send');
    await enterAddress();
    await review();
    mockWalletApi.getBitcoinFees = async () => ({ rates: { fast: 2, normal: 1, slow: 1 } });
    await press('Confirm and send');
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(screen.getByTestId('passkey-send-fee-changed')).toBeInTheDocument();
    // Confirmed again, the payment of the review is the one that is signed.
    mockSubmit.mockResolvedValueOnce({ txid: TXID });
    await press('Confirm and send');
    expect(await screen.findByText('Payment sent')).toBeInTheDocument();
    expect(mockPrepare).toHaveBeenCalledTimes(1);
  });

  it('holds no payment up when it cannot be read', async () => {
    page();
    await openAccount();
    await press('Send');
    await enterAddress();
    await review();
    mockWalletApi.getBitcoinFees = async () => Promise.reject(new Error('500'));
    mockSubmit.mockResolvedValueOnce({ txid: TXID });
    await press('Confirm and send');
    expect(await screen.findByText('Payment sent')).toBeInTheDocument();
  });
});

inBothDesigns('a signed payment that wallet-api ends before it is confirmed again', () => {
  it('is prepared again for a new confirmation and says so when that one ends too', async () => {
    const ended = () => Object.assign(new Error(PASSKEY_ERROR_PREPARE_ENDED), { code: 'PrepareExpired' });
    page();
    await openAccount();
    await press('Send');
    mockSubmit.mockRejectedValueOnce(failed('confirmation-failed', { cause: new Error('declined') }));
    await pay();
    mockConfirmAndSubmit.mockRejectedValueOnce(failed('confirmation-failed', { cause: ended() }));
    await press(CONFIRM_AGAIN);
    expect(screen.getByTestId('passkey-send-prepared-again')).toBeInTheDocument();
    expect(screen.queryByText(PASSKEY_ERROR_PREPARE_ENDED)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CONFIRM_AGAIN })).not.toBeInTheDocument();
    expect(mockPrepare).toHaveBeenCalledTimes(2);
    expect(mockSubmit).toHaveBeenCalledTimes(1);

    mockSubmit.mockRejectedValueOnce(ended());
    await press('Confirm and send');
    expect(screen.getByText(PASSKEY_ERROR_PREPARE_ENDED)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CONFIRM_AGAIN })).not.toBeInTheDocument();
    expect(mockPrepare).toHaveBeenCalledTimes(2);
    expect(mockSubmit).toHaveBeenCalledTimes(2);

    // Nothing signed is kept: Try again prepares a new payment for a review and submits nothing.
    await press('Try again');
    expect(mockPrepare).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeInTheDocument();
    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(mockConfirmAndSubmit).toHaveBeenCalledTimes(1);
  });
});
