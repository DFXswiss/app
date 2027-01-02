// The page that sends on the EVM networks: the form, the review of what the device checked, the result, and the payments
// on their way with Speed up and Cancel. The package's EvmSend is mocked where wallet-client.ts builds it; the state of
// the payment (passkey-evm-payment.ts) is the real one.
const mockDevice: { store?: DeviceStore } = {};
jest.mock('@dfx.swiss/wallet', () => ({
  ...jest.requireActual('@dfx.swiss/wallet'),
  createDefaultKeyValueStore: () => mockDevice.store,
}));
const mockSend = {
  account: jest.fn(),
  send: jest.fn(),
  speedUp: jest.fn(),
  cancelPayment: jest.fn(),
  submit: jest.fn(),
  outcome: jest.fn(),
  release: jest.fn(),
};
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ evmSend: () => mockSend }),
}));
// The page follows its payment with the live updates of the session, which wait for the config here; the tests publish
// their events themselves (publishLiveVersion). The stream has its own tests (passkey-payment-status.test.ts).
jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useWalletApi: () => ({ getConfig: () => new Promise(() => undefined) }),
}));
let mockEnv = 'prd';
jest.mock('../components/home/wallet/passkey-host', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-host'),
  walletEnvForHost: () => mockEnv,
}));
let mockLocale = 'en-US';
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: mockLocale,
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));

import type { WalletEvmNetworkId, WalletEvmPayment } from '@dfx.swiss/core';
import type { EvmPaymentReview, EvmReviewer } from '@dfx.swiss/wallet';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { confirmationCancelled } from '../components/home/wallet/passkey-confirm-request';
import {
  PASSKEY_ERROR_AMOUNT,
  PASSKEY_ERROR_CANCELLED,
  PASSKEY_ERROR_DESTINATION,
  PASSKEY_ERROR_NOT_SENT,
  PASSKEY_ERROR_PAYMENT_IN_FLIGHT,
  PASSKEY_ERROR_SESSION,
} from '../components/home/wallet/passkey-error-text';
import EvmSendEntry from '../components/home/wallet/passkey-evm-entry';
import {
  EVM_ERROR_FALLBACK,
  EVM_ERROR_NOT_REGISTERED,
  EVM_ERROR_RECORDS,
  EVM_ERROR_REPLACEMENT_NOT_SENT,
  EVM_ERROR_REPLACEMENT_TAKEN,
} from '../components/home/wallet/passkey-evm-error-text';
import { estimatedEvmPayment } from '../components/home/wallet/passkey-evm-estimate';
import {
  EVM_CANCEL_OPEN,
  EVM_CANCELLED,
  EVM_CANCELLED_TOO_LATE,
  evmCancellations,
  evmOnTheWay,
} from '../components/home/wallet/passkey-evm-outgoing';
import { endEvmPayments, getEvmProgress } from '../components/home/wallet/passkey-evm-payment';
import { EVM_PAYMENTS } from '../components/home/wallet/passkey-evm-records';
import type { EvmRegistration } from '../components/home/wallet/passkey-evm-registration';
import PasskeyEvmSend, {
  EVM_ASK_HINT,
  EVM_ASSETS_FAILED,
  EVM_CANCEL_BODY,
  EVM_CANCEL_MAY_BE_SENT,
  EVM_CANCEL_RESUBMIT,
  EVM_CANCEL_SENT,
  EVM_MAXIMUM_HINT,
  EVM_NO_ASSETS,
  EVM_NOT_CARRIED_OUT,
  EVM_RECORDS_UNREADABLE,
  EVM_SIMULATED,
  EVM_SPEED_UP_BODY,
  EVM_SPEED_UP_MAY_BE_SENT,
  EVM_SPEED_UP_RESUBMIT,
} from '../components/home/wallet/passkey-evm-send';
import { PRICES_NOT_CURRENT } from '../components/home/wallet/passkey-fiat-value';
import { lockWallet } from '../components/home/wallet/passkey-guard';
import {
  LIVE_BACKOFF_MAX_MS,
  LIVE_BACKOFF_MIN_MS,
  LOST_LIVE_EVENT,
  publishLiveVersion,
} from '../components/home/wallet/passkey-live';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { SendPageStepContext, type SendPageStep } from '../components/home/wallet/passkey-wallet-page';
import { FeatureFlags } from '../config/feature-flags';
import { DeviceStore } from '../__fixtures__/device-store';
import {
  evmAccountOf,
  evmPayment,
  evmReview,
  HASH,
  RECIPIENT,
  REGISTRY,
  registryAsset,
  TOKEN,
} from '../__fixtures__/evm-wallet';

const store = new DeviceStore();
mockDevice.store = store;
const loadRegistry = jest.fn();
const onChanged = jest.fn();
const onDone = jest.fn();
const onRegister = jest.fn();
const setBack = jest.fn();
const failure = (code: string, extra: object = {}) => Object.assign(new Error(code), { code, ...extra });
const signed = { network: 'Ethereum', prepareId: 'p-1', expiresAt: '', transaction: '0x', hash: HASH };
const flags = { ...FeatureFlags };
let count = 0;
let accounts: Partial<Record<WalletEvmNetworkId, unknown>>;

const sessionOf = (change: Partial<OpenPasskey> = {}): OpenPasskey => ({
  token: `evm-page-${count}`,
  accountId: `account-${count}`,
  bitcoinNetwork: 'mainnet',
  keys: { wipe: () => undefined } as unknown as OpenPasskey['keys'],
  ...change,
});

// Long enough for a payment that reads the device's store before it starts.
const tick = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

// A payment of the package that shows `review` and ends as `end` says after the user's yes.
function payment(review: EvmPaymentReview, end: () => Promise<WalletEvmPayment> = async () => evmPayment()) {
  return async (_params: unknown, confirm: EvmReviewer) => {
    if ((await confirm(review)) !== true) throw failure('evm-payment-cancelled');
    return { payment: await end(), review, signed, kept: review.payment };
  };
}

async function open(
  networks: WalletEvmNetworkId[] = ['Ethereum', 'Polygon'],
  currency: 'CHF' | 'EUR' = 'CHF',
  first: EvmRegistration = 'confirmed',
) {
  const page = (offered: WalletEvmNetworkId[], registration: EvmRegistration = 'confirmed') => (
    <SendPageStepContext.Provider value={{ setBack } as unknown as SendPageStep}>
      <PasskeyEvmSend
        networks={[...offered]}
        registration={registration}
        onRegister={onRegister}
        loadRegistry={loadRegistry}
        currency={currency}
        onChanged={onChanged}
        onDone={onDone}
      />
    </SendPageStepContext.Provider>
  );
  const view = render(page(networks, first));
  await tick();
  const show = async (...args: Parameters<typeof page>) => void (view.rerender(page(...args)), await tick());
  return { ...view, offer: show, register: (registration: EvmRegistration) => show(networks, registration) };
}

const field = (name: string | RegExp) => screen.getByLabelText(name);
const type = (name: string | RegExp, value: string) => fireEvent.change(field(name), { target: { value } });
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
  await tick();
};
// The page is gone and opened again in the same wallet: the memory of the tab is empty, the device's store is not.
async function reload(page: { unmount: () => void }): Promise<void> {
  page.unmount();
  await act(async () => setOpenPasskey(undefined));
  await act(async () => setOpenPasskey(sessionOf()));
  await open();
}
const options = (name: string) =>
  within(field(name))
    .getAllByRole('option')
    .map((option) => option.textContent);
async function fill(amount = '1.5', recipient = RECIPIENT): Promise<void> {
  type('Recipient', recipient);
  type(/^Amount \(/, amount);
}
const back = () => setBack.mock.calls.at(-1)?.[0] as (() => void) | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  Object.values(mockSend).forEach((method) => method.mockReset());
  Object.assign(FeatureFlags, flags, { walletFiatValues: true });
  mockLocale = 'en-US';
  accounts = {
    Ethereum: evmAccountOf('Ethereum', {
      balances: [{ assetId: 'Ethereum/ETH', amount: '2500000000000000000' }] as never,
    }),
    Polygon: evmAccountOf('Polygon'),
  };
  mockSend.account.mockImplementation(async (network: WalletEvmNetworkId) => {
    const account = accounts[network];
    if (account instanceof Error) throw account;
    return account;
  });
  loadRegistry.mockReset().mockResolvedValue(REGISTRY);
  count += 1;
  store.data.clear();
  store.fails = false;
  mockEnv = 'prd';
  setOpenPasskey(sessionOf());
});
// A submit that ends only with its test: a payment on its way keeps the slot of the wallet, also for the next test.
const pending: ((error: Error) => void)[] = [];
const never = () => new Promise<never>((_resolve, reject) => pending.push(reject));
afterEach(async () => {
  await act(async () => setOpenPasskey(undefined));
  pending.splice(0).forEach((end) => end(new Error('the page is gone')));
  await tick();
});
afterAll(() => {
  Object.assign(FeatureFlags, flags);
});

describe('the form', () => {
  it('offers the registry’s assets on the offered networks only', async () => {
    const { offer } = await open();
    expect(options('Asset')).toEqual(['ETH · Ether', 'ZCHF', 'POL']);
    expect(options('Network')).toEqual(['Ethereum']);
    expect(screen.getByTestId('passkey-evm-available')).toHaveTextContent('Available 2.5 ETH');
    type('Asset', 'ZCHF');
    expect(options('Network')).toEqual(['Ethereum', 'Polygon PoS']);
    expect(screen.getByTestId('passkey-evm-available')).toBeEmptyDOMElement();
    // The network stays where the next asset exists on it, else the asset's own one is taken.
    type('Network', 'Polygon');
    type('Asset', 'POL');
    expect(field('Network')).toHaveValue('Polygon');
    type('Asset', 'ZCHF');
    expect(field('Network')).toHaveValue('Polygon');
    type('Asset', 'ETH');
    expect(field('Network')).toHaveValue('Ethereum');
    // wallet-api switches a network off: its assets are gone.
    await offer(['Polygon']);
    expect(options('Asset')).toEqual(['ZCHF', 'POL']);
  });

  it('says so when no asset can be sent, and when the registry cannot be loaded', async () => {
    loadRegistry.mockResolvedValue({ ...REGISTRY, assets: [registryAsset({ send: false })] });
    const { unmount } = await open();
    expect(screen.getByTestId('passkey-evm-no-assets')).toHaveTextContent(EVM_NO_ASSETS);
    unmount();
    loadRegistry.mockRejectedValue(failure('WalletFeatureDisabled', { statusCode: 403 }));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(EVM_ASSETS_FAILED);
    loadRegistry.mockResolvedValue(REGISTRY);
    await press('Try again');
    expect(screen.getByTestId('passkey-evm-send')).toBeInTheDocument();
  });

  it('waits for the registry, and takes an answer after the page is gone for nothing', async () => {
    let answer: (value: unknown) => void = () => undefined;
    loadRegistry.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = await open();
    expect(screen.getByRole('status')).toHaveTextContent('Loading assets');
    unmount();
    await act(async () => answer(REGISTRY));
    loadRegistry.mockReturnValue(new Promise((_resolve, reject) => (answer = reject)));
    const second = await open();
    second.unmount();
    await act(async () => answer(new Error('late')));
  });

  it('shows why the account of a network could not be read, and still sends', async () => {
    accounts.Ethereum = failure('AddressNotRegistered', { statusCode: 409 });
    await open();
    expect(screen.getByTestId('passkey-evm-account-failed')).toHaveTextContent('still setting up your address');
    accounts.Ethereum = evmAccountOf('Ethereum');
    await act(async () => publishLiveVersion());
    expect(screen.queryByTestId('passkey-evm-account-failed')).toBeNull();
  });

  describe('a read of the account that fails after an event', () => {
    beforeEach(() => {
      jest.spyOn(Math, 'random').mockReturnValue(0);
    });
    afterEach(() => {
      jest.useRealTimers();
      jest.mocked(Math.random).mockRestore();
    });
    const reads = () => mockSend.account.mock.calls.filter(([network]) => network === 'Ethereum').length;
    const pass = (ms: number) => act(async () => jest.advanceTimersByTime(ms));
    const balance = (amount: string) =>
      evmAccountOf('Ethereum', { balances: [{ assetId: 'Ethereum/ETH', amount }] as never });
    const available = () => screen.getByTestId('passkey-evm-available');

    it('keeps what is shown and is repeated until one answers', async () => {
      await open();
      jest.useFakeTimers();
      accounts.Ethereum = failure('InternalServerError', { statusCode: 500 });
      await act(async () => publishLiveVersion());
      const failed = reads();
      expect(available()).toHaveTextContent('Available 2.5 ETH');
      expect(screen.queryByTestId('passkey-evm-account-failed')).toBeNull();
      accounts.Ethereum = balance('1000000000000000000');
      await pass(LIVE_BACKOFF_MIN_MS);
      expect(reads()).toBe(failed + 1);
      expect(available()).toHaveTextContent('Available 1 ETH');
      // It answered: nothing is repeated any more.
      await pass(LIVE_BACKOFF_MAX_MS);
      expect(reads()).toBe(failed + 1);
    });

    it('keeps what is shown and is not repeated when wallet-api refuses it for good', async () => {
      await open();
      jest.useFakeTimers();
      accounts.Ethereum = failure('WalletFeatureDisabled', { statusCode: 403 });
      await act(async () => publishLiveVersion());
      const refused = reads();
      expect(available()).toHaveTextContent('Available 2.5 ETH');
      await pass(LIVE_BACKOFF_MAX_MS);
      expect(reads()).toBe(refused);
    });

    it('ends its repetitions with the page', async () => {
      const { unmount } = await open();
      jest.useFakeTimers();
      accounts.Ethereum = new Error('network');
      await act(async () => publishLiveVersion());
      const failed = reads();
      unmount();
      await pass(LIVE_BACKOFF_MAX_MS);
      expect(reads()).toBe(failed);
    });
  });

  it('shows the answer of a slow read although an event started the next one, and never an older one after it', async () => {
    await open();
    const answers: ((account: unknown) => void)[] = [];
    mockSend.account.mockImplementation(
      (network: WalletEvmNetworkId) =>
        new Promise((resolve) => (network === 'Ethereum' ? answers.push(resolve) : undefined)),
    );
    const balance = (amount: string) =>
      evmAccountOf('Ethereum', { balances: [{ assetId: 'Ethereum/ETH', amount }] as never });
    for (let index = 0; index < 3; index += 1) await act(async () => publishLiveVersion());
    await act(async () => answers[0](balance('1000000000000000000')));
    expect(screen.getByTestId('passkey-evm-available')).toHaveTextContent('Available 1 ETH');
    await act(async () => answers[2](balance('3000000000000000000')));
    await act(async () => answers[1](balance('2000000000000000000')));
    expect(screen.getByTestId('passkey-evm-available')).toHaveTextContent('Available 3 ETH');
  });

  it('asks for a recipient and an amount before anything is prepared', async () => {
    await open();
    await press('Continue');
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_DESTINATION);
    expect(field('Recipient')).toBeInvalid();
    type('Recipient', RECIPIENT);
    expect(screen.queryByRole('alert')).toBeNull();
    await press('Continue');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter an amount');
    expect(field(/^Amount \(/)).toBeInvalid();
    type(/^Amount \(/, 'abc');
    await press('Continue');
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_AMOUNT);
    expect(mockSend.send).not.toHaveBeenCalled();
  });

  it.each([
    ['the native coin', 'ETH', 'native', '1500000000000000000'],
    ['a token', 'ZCHF', { token: TOKEN }, '1500000000000000000'],
  ])(
    'hands %s, the amount in its smallest unit and the fee choice to the package',
    async (_name, key, asset, amount) => {
      mockSend.send.mockReturnValue(new Promise(() => undefined));
      await open();
      type('Asset', key);
      await fill('1.5', ` ${RECIPIENT} `);
      expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'true');
      await press('Fast');
      await press('Continue');
      expect(mockSend.send).toHaveBeenCalledWith(
        { network: 'Ethereum', asset, recipient: RECIPIENT, amount, fee: 'fast' },
        expect.any(Function),
      );
      expect(screen.getByTestId('passkey-evm-preparing')).toBeInTheDocument();
    },
  );

  it('leaves the maximum to wallet-api', async () => {
    mockSend.send.mockReturnValue(new Promise(() => undefined));
    await open();
    await fill('');
    await press('Maximum');
    expect(field(/^Amount \(/)).toBeDisabled();
    expect(screen.getByTestId('passkey-evm-available')).toHaveTextContent(EVM_MAXIMUM_HINT);
    await press('Maximum');
    expect(field(/^Amount \(/)).toBeEnabled();
    await press('Maximum');
    await press('Continue');
    expect(mockSend.send.mock.calls[0][0]).toMatchObject({ amount: 'max', fee: 'normal' });
  });

  it('says which coin is missing for the fee, and keeps what was typed', async () => {
    const refusal = { code: 'InsufficientFundsForFee', assetId: 'Ethereum/ETH', missing: '10000000000000000' };
    mockSend.send.mockRejectedValue(failure('evm-payment-refused', { refusal }));
    await open();
    await fill();
    await press('Continue');
    expect(screen.getByTestId('passkey-evm-failure')).toHaveTextContent(
      'The network fee on Ethereum is paid in ETH, and your balance does not cover it: 0.01 ETH are missing. Nothing was sent.',
    );
    expect(field('Recipient')).toHaveValue(RECIPIENT);
    expect(field(/^Amount \(/)).toHaveValue('1.5');
    expect(onChanged).not.toHaveBeenCalled();
  });
});

// The registration of the EVM address (passkey-evm-registration.ts) decides whether the address is used at all.
describe('the registration of the address', () => {
  it('waits for it, then reads the accounts and shows the form and the payments on their way', async () => {
    accounts.Ethereum = evmAccountOf('Ethereum', { outgoing: [evmPayment()] });
    const { register } = await open(undefined, 'CHF', 'waiting');
    expect(screen.getByRole('status')).toHaveTextContent('Loading assets');
    expect(screen.queryByTestId('passkey-evm-send')).toBeNull();
    expect(mockSend.account).not.toHaveBeenCalled();
    await register('confirmed');
    expect(mockSend.account.mock.calls).toEqual([['Ethereum'], ['Polygon']]);
    expect(screen.getByTestId('passkey-evm-send')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-evm-outgoing')).toBeInTheDocument();
  });

  it('says that it failed and offers Try again, without a form, Speed up or Cancel', async () => {
    accounts.Ethereum = evmAccountOf('Ethereum', { outgoing: [evmPayment()] });
    await open(undefined, 'CHF', 'failed');
    expect(screen.getByRole('alert')).toHaveTextContent(EVM_ERROR_NOT_REGISTERED);
    expect(screen.queryByTestId('passkey-evm-send')).toBeNull();
    expect(screen.queryByTestId('passkey-evm-outgoing')).toBeNull();
    expect(mockSend.account).not.toHaveBeenCalled();
    await press('Try again');
    expect(onRegister).toHaveBeenCalledTimes(1);
  });

  it.each(['waiting', 'failed'] as const)('shows a payment without an outcome also while it is %s', async (state) => {
    mockSend.send.mockImplementation(payment(evmReview(), () => Promise.reject(failure('submit-unknown', { signed }))));
    const { register } = await open();
    await fill();
    await press('Continue');
    await press('Confirm and send');
    await register(state);
    expect(screen.getByTestId('passkey-evm-unknown')).toBeInTheDocument();
  });
});

describe('a network wallet-api switches off', () => {
  it.each(['while it is prepared', 'in its review'])('declines a payment on it %s', async (step) => {
    const answered = jest.fn();
    let arrive: () => void = () => undefined;
    mockSend.send.mockImplementation(async (_params: unknown, confirm: EvmReviewer) => {
      await new Promise<void>((resolve) => (arrive = resolve));
      answered(await confirm(evmReview()));
      throw failure('evm-payment-cancelled');
    });
    const { offer } = await open();
    await fill();
    await press('Continue');
    if (step === 'in its review') {
      await act(async () => arrive());
      expect(screen.getByTestId('passkey-evm-review')).toBeInTheDocument();
    }
    // Another network going off changes nothing.
    await offer(['Ethereum']);
    expect(screen.queryByTestId('passkey-evm-send')).toBeNull();
    await offer(['Polygon']);
    await act(async () => arrive());
    expect(answered).toHaveBeenCalledWith(false);
    expect(screen.getByTestId('passkey-evm-send')).toBeInTheDocument();
    expect(options('Asset')).toEqual(['ZCHF', 'POL']);
    expect(getEvmProgress()).toBeUndefined();
  });

  it('keeps a confirmed payment on it, and says why it was not sent', async () => {
    let fail: (error: Error) => void = () => undefined;
    mockSend.send.mockImplementation(payment(evmReview(), () => new Promise((_resolve, reject) => (fail = reject))));
    const { offer } = await open();
    await fill();
    await press('Continue');
    await press('Confirm and send');
    await offer(['Polygon']);
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    await act(async () => fail(new Error('not confirmed')));
    await tick();
    expect(screen.getByTestId('passkey-evm-failure')).toBeInTheDocument();
  });

  it('takes Speed up and Cancel of its payments away', async () => {
    accounts.Ethereum = evmAccountOf('Ethereum', { outgoing: [evmPayment()] });
    const { offer } = await open();
    expect(screen.getByTestId('passkey-evm-outgoing')).toBeInTheDocument();
    await offer(['Polygon']);
    expect(screen.queryByTestId('passkey-evm-outgoing')).toBeNull();
  });
});

describe('the review', () => {
  const fiat = {
    chf: { amount: '4500', fee: '0.12' },
    eur: { amount: null, fee: null },
    sourceTime: '',
    stale: true,
    testValue: true,
  };

  async function review(shown: EvmPaymentReview, end?: () => Promise<WalletEvmPayment>): Promise<void> {
    mockSend.send.mockImplementation(payment(shown, end));
    await fill();
    await press('Continue');
  }

  it('shows the checked transaction with wallet-api’s values, and sends only after the yes', async () => {
    let finish: (value: WalletEvmPayment) => void = () => undefined;
    await open();
    await review(evmReview({ fiat: fiat as never, l1DataFee: BigInt('2000000000000') }), () => {
      return new Promise((resolve) => (finish = resolve));
    });
    expect(screen.getByRole('heading', { name: 'Check the payment' })).toHaveFocus();
    expect(screen.getByTestId('passkey-evm-amount')).toHaveTextContent(/^1.5 ETH≈ .*4,500/);
    expect(screen.getByTestId('passkey-evm-recipient')).toContainElement(screen.getByLabelText(RECIPIENT));
    expect(screen.getByTestId('passkey-evm-network')).toHaveTextContent('Ethereum');
    expect(screen.getByTestId('passkey-evm-fee')).toHaveTextContent(/^0.000042 ETH≈ .*0.12/);
    expect(screen.getByTestId('passkey-evm-l1-fee')).toHaveTextContent('0.000002 ETH');
    // wallet-api names the values as those of a test chain.
    expect(screen.getByText(EVM_SIMULATED)).toBeInTheDocument();
    expect(screen.getByText(PRICES_NOT_CURRENT)).toBeInTheDocument();
    expect(getEvmProgress()).toBeUndefined();
    await press('Confirm and send');
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    expect(back()).toBeUndefined();
    await act(async () => finish(evmPayment()));
    expect(screen.getByRole('heading', { name: 'Payment sent' })).toHaveFocus();
    expect(screen.getByTestId('passkey-evm-hash')).toHaveTextContent(HASH);
    expect(onChanged).toHaveBeenCalledTimes(1);
    await press('Done');
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(getEvmProgress()).toBeUndefined();
  });

  it('shows no value wallet-api does not name, and none while the values are off', async () => {
    const { unmount } = await open(undefined, 'EUR');
    await review(evmReview({ fiat: { ...fiat, stale: false, testValue: false } as never }));
    expect(screen.getByTestId('passkey-evm-amount')).toHaveTextContent(/^1.5 ETH$/);
    expect(screen.queryByTestId('passkey-evm-l1-fee')).toBeNull();
    expect(screen.queryByText(EVM_SIMULATED)).toBeNull();
    unmount();
    FeatureFlags.walletFiatValues = false;
    await open();
    await review(evmReview({ fiat: fiat as never }));
    expect(screen.getByTestId('passkey-evm-fee')).toHaveTextContent(/^0.000042 ETH$/);
  });

  it('goes back to the form top left without a failure, and nothing was sent', async () => {
    await open();
    expect(back()).toBeUndefined();
    await review(evmReview());
    await act(async () => back()?.());
    expect(screen.getByTestId('passkey-evm-send')).toBeInTheDocument();
    expect(field('Recipient')).toHaveValue(RECIPIENT);
    expect(screen.queryByTestId('passkey-evm-failure')).toBeNull();
    expect(getEvmProgress()).toBeUndefined();
  });

  it('declines a review that arrives after the user went back', async () => {
    let arrive: () => void = () => undefined;
    const answered = jest.fn();
    mockSend.send.mockImplementation(async (_params: unknown, confirm: EvmReviewer) => {
      await new Promise<void>((resolve) => (arrive = resolve));
      answered(await confirm(evmReview()));
      throw failure('evm-payment-cancelled');
    });
    await open();
    await fill();
    await press('Continue');
    await act(async () => back()?.());
    expect(screen.getByTestId('passkey-evm-send')).toBeInTheDocument();
    // A second payment meanwhile keeps its own step when the first one ends.
    const first = arrive;
    await press('Continue');
    await act(async () => first());
    expect(answered).toHaveBeenCalledWith(false);
    expect(screen.getByTestId('passkey-evm-preparing')).toBeInTheDocument();
  });

  it('shows the review when an event ends the estimate, never that of a payment the user left', async () => {
    const answers: boolean[] = [];
    const prepareIds = ['p-1', 'p-2'];
    mockSend.send.mockImplementation(async (_params: unknown, confirm: EvmReviewer) => {
      const change = { prepareId: prepareIds.shift() as string, hash: null };
      const { prepareId } = await estimatedEvmPayment(
        {
          prepare: async () => evmPayment({ ...change, state: 'estimating' }),
          read: async () => evmPayment({ ...change, state: 'prepared' }),
          release: async () => undefined,
        },
        new AbortController().signal,
      );
      const amount = BigInt(prepareId === 'p-1' ? '1500000000000000000' : '2000000000000000000');
      const { summary } = evmReview();
      const confirmed = await confirm(evmReview({ prepareId, summary: { ...summary, amount } }));
      answers.push(confirmed === true);
      throw failure('send-cancelled');
    });
    await open();
    await fill();
    await press('Continue');
    await act(async () => back()?.());
    await fill('2');
    await press('Continue');
    expect(screen.getByTestId('passkey-evm-preparing')).toBeInTheDocument();
    await act(async () => publishLiveVersion());
    await tick();
    expect(answers).toEqual([false]);
    expect(screen.getByTestId('passkey-evm-amount')).toHaveTextContent('2 ETH');
  });

  it('declines the review when the page is left, and shows a confirmed payment again on return', async () => {
    const { unmount } = await open();
    await review(evmReview());
    unmount();
    await tick();
    expect(getEvmProgress()).toBeUndefined();
    const second = await open();
    let finish: (value: WalletEvmPayment) => void = () => undefined;
    await review(evmReview(), () => new Promise((resolve) => (finish = resolve)));
    await press('Confirm and send');
    second.unmount();
    await open();
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    await act(async () => finish(evmPayment()));
    expect(screen.getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
  });
});

describe('the result', () => {
  async function send(end: () => Promise<WalletEvmPayment>, shown = evmReview()): Promise<void> {
    mockSend.send.mockImplementation(payment(shown, end));
    await open();
    await fill();
    await press('Continue');
    await press('Confirm and send');
  }

  it('says that the network did not carry a payment out, also without a hash', async () => {
    await send(async () => evmPayment({ state: 'reverted', hash: null }));
    expect(screen.getByRole('heading', { name: EVM_NOT_CARRIED_OUT })).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-evm-hash')).toBeNull();
  });

  it('copies the hash, and says so only when it was copied', async () => {
    const writeText = jest.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await send(async () => evmPayment());
    await press('Copy transaction ID');
    expect(screen.queryByText('Copied')).toBeNull();
    await press('Copy transaction ID');
    expect(writeText).toHaveBeenLastCalledWith(HASH);
    expect(screen.getByText('Copied')).toBeInTheDocument();
  });

  it('shows a refused submit in the form', async () => {
    await send(() => Promise.reject(failure('submit-refused', { signed })));
    expect(screen.getByTestId('passkey-evm-failure')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-evm-send')).toBeInTheDocument();
  });

  it('keeps a payment without an answer and submits the same one again', async () => {
    await send(() => Promise.reject(failure('submit-unknown', { signed })));
    expect(screen.getByTestId('passkey-evm-unknown')).toHaveTextContent('The payment may have been sent.');
    expect(screen.getByTestId('passkey-evm-hash')).toHaveTextContent(HASH);
    onChanged.mockClear();
    mockSend.submit.mockResolvedValue(evmPayment());
    await press('Try again');
    expect(mockSend.submit).toHaveBeenCalledWith(signed, { outcomeUnknown: true });
    expect(screen.getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('says why the payment could not be submitted again', async () => {
    await send(() => Promise.reject(failure('submit-unknown', { signed })));
    await act(async () => setOpenPasskey(sessionOf({ keys: undefined })));
    await press('Try again');
    expect(screen.getByTestId('passkey-evm-unknown')).toHaveTextContent('Open your DFX Web Wallet first.');
  });
});

// README of @dfx.swiss/wallet, "EVM send flow": "No second payment after `submit-unknown`" is the duty of the app.
describe('a payment whose outcome is unknown', () => {
  async function lose(end: () => Promise<WalletEvmPayment>): ReturnType<typeof open> {
    mockSend.send.mockImplementation(payment(evmReview(), end));
    const page = await open();
    await fill();
    await press('Continue');
    await press('Confirm and send');
    return page;
  }
  const lost = () => lose(() => Promise.reject(failure('submit-unknown', { signed })));
  const expectLed = () => {
    expect(screen.getByTestId('passkey-evm-unknown')).toHaveTextContent('The payment may have been sent.');
    expect(screen.getByTestId('passkey-evm-outcome')).toHaveTextContent('1.5 ETH');
    expect(screen.queryByTestId('passkey-evm-send')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  };

  it('stands in place of the form after the way back and after a reload', async () => {
    const page = await lost();
    expectLed();
    expect(back()).toBeUndefined();
    page.unmount();
    const again = await open();
    expectLed();
    await reload(again);
    expectLed();
    expect(screen.getByTestId('passkey-evm-hash')).toHaveTextContent(HASH);
    let answer: (value: WalletEvmPayment) => void = () => undefined;
    mockSend.submit.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await press('Try again');
    expectLed();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled();
    await act(async () => answer(evmPayment()));
    expect(screen.getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    expect(mockSend.send).toHaveBeenCalledTimes(1);
  });

  it('is asked for after a reload during the submit, and the form returns only when nothing was sent', async () => {
    const page = await lose(never);
    await reload(page);
    expectLed();
    expect(screen.getByTestId('passkey-evm-unknown')).toHaveTextContent(EVM_ASK_HINT);
    expect(screen.queryByTestId('passkey-evm-hash')).toBeNull();
    // A real reload takes the old page with its slot of the wallet, and leaves what the device kept.
    const [key] = await store.keys(EVM_PAYMENTS);
    const record = await store.get(EVM_PAYMENTS, key);
    pending.splice(0).forEach((end) => end(new Error('the page is gone')));
    await tick();
    await store.set(EVM_PAYMENTS, key, record);
    await reload({ unmount: cleanup });
    expectLed();
    mockSend.outcome.mockRejectedValue(new Error('network'));
    await press('Try again');
    expectLed();
    mockSend.outcome.mockRejectedValue(failure('PaymentNotSubmitted'));
    mockSend.release.mockResolvedValue(undefined);
    await press('Try again');
    expect(mockSend.submit).not.toHaveBeenCalled();
    expect(mockSend.release).toHaveBeenCalledWith('Ethereum', 'p-1');
    expect(screen.getByTestId('passkey-evm-failure')).toHaveTextContent(PASSKEY_ERROR_NOT_SENT);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  // wallet-api announces every change of a payment on the event stream of its account (passkey-live.ts).
  const event = async () => {
    await act(async () => publishLiveVersion());
    await tick();
  };

  it('settles by itself when an event of wallet-api reports that it was sent', async () => {
    mockSend.outcome.mockResolvedValue(evmPayment({ state: 'prepared' }));
    await lost();
    expectLed();
    onChanged.mockClear();
    mockSend.outcome.mockResolvedValue(evmPayment({ state: 'confirmed' }));
    await event();
    expect(screen.getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-evm-unknown')).toBeNull();
    expect(mockSend.outcome).toHaveBeenLastCalledWith({ network: 'Ethereum', prepareId: 'p-1', hash: HASH });
    expect(mockSend.submit).not.toHaveBeenCalled();
    expect(await store.keys(EVM_PAYMENTS)).toEqual([]);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['never received it', () => Promise.reject(failure('PaymentNotSubmitted', { statusCode: 409 })), 1],
    ['no longer knows it', () => Promise.reject(failure('PrepareNotFound', { statusCode: 404 })), 0],
    ['rejected it', async () => evmPayment({ state: 'rejected' }), 0],
  ])('says that nothing was sent when wallet-api %s, after an event', async (_name, answer, released) => {
    mockSend.outcome.mockResolvedValue(evmPayment({ state: 'prepared' }));
    mockSend.release.mockResolvedValue(undefined);
    await lost();
    expectLed();
    mockSend.outcome.mockImplementation(answer);
    await event();
    expect(screen.getByTestId('passkey-evm-failure')).toHaveTextContent(PASSKEY_ERROR_NOT_SENT);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    expect(mockSend.release).toHaveBeenCalledTimes(released);
    expect(mockSend.submit).not.toHaveBeenCalled();
    expect(await store.keys(EVM_PAYMENTS)).toEqual([]);
  });

  it('repeats a read without an answer until wallet-api says what became of it', async () => {
    mockSend.outcome.mockRejectedValue(new Error('network'));
    await lost();
    expectLed();
    jest.spyOn(Math, 'random').mockReturnValue(0);
    jest.useFakeTimers();
    try {
      await act(async () => publishLiveVersion());
      mockSend.outcome.mockResolvedValue(evmPayment());
      await act(async () => jest.advanceTimersByTime(LIVE_BACKOFF_MIN_MS));
      await act(async () => undefined);
    } finally {
      jest.useRealTimers();
      jest.mocked(Math.random).mockRestore();
    }
    expect(screen.getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
  });

  // Another tab may still be signing it: releasing it here would stop it there.
  it('is not released by itself while no submit of it has ended', async () => {
    const page = await lose(never);
    mockSend.outcome.mockRejectedValue(failure('PaymentNotSubmitted', { statusCode: 409 }));
    await reload(page);
    await event();
    expectLed();
    expect(mockSend.outcome).toHaveBeenCalledWith({ network: 'Ethereum', prepareId: 'p-1', hash: undefined });
    expect(mockSend.release).not.toHaveBeenCalled();
    mockSend.outcome.mockResolvedValue(evmPayment());
    await event();
    expect(screen.getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
  });

  it('leaves the answer to Try again while it asks', async () => {
    await lost();
    let answer: (value: WalletEvmPayment) => void = () => undefined;
    mockSend.submit.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await press('Try again');
    mockSend.outcome.mockClear().mockRejectedValue(failure('PaymentNotSubmitted', { statusCode: 409 }));
    await event();
    expect(mockSend.outcome).not.toHaveBeenCalled();
    expectLed();
    await act(async () => answer(evmPayment()));
    expect(screen.getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
  });

  it.each([
    ['the network did not carry it out', 'reverted'],
    ['it was rejected', 'rejected'],
  ] as const)('shows after Payment sent that %s, with the event that reports it', async (_name, state) => {
    mockSend.outcome.mockResolvedValue(evmPayment());
    await lose(async () => evmPayment());
    expect(screen.getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    mockSend.outcome.mockResolvedValue(evmPayment({ state }));
    await event();
    expect(screen.queryByRole('heading', { name: 'Payment sent' })).toBeNull();
    if (state === 'reverted') {
      expect(screen.getByRole('heading', { name: EVM_NOT_CARRIED_OUT })).toHaveFocus();
      expect(screen.getByTestId('passkey-evm-hash')).toHaveTextContent(HASH);
    } else {
      expect(screen.getByTestId('passkey-evm-failure')).toHaveTextContent(PASSKEY_ERROR_NOT_SENT);
    }
    expect(mockSend.submit).not.toHaveBeenCalled();
    expect(mockSend.release).not.toHaveBeenCalled();
  });

  it('is sent once for a repeated tap', async () => {
    mockSend.send.mockImplementation(payment(evmReview(), never));
    await open();
    await fill();
    const next = screen.getByRole('button', { name: 'Continue' });
    await act(async () => {
      fireEvent.click(next);
      fireEvent.click(next);
    });
    await tick();
    const confirm = screen.getByRole('button', { name: 'Confirm and send' });
    await act(async () => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });
    await tick();
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    expect(mockSend.send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['cancellation', 'cancel', 'Cancel payment', 'cancelPayment', EVM_CANCEL_MAY_BE_SENT, EVM_CANCEL_RESUBMIT],
    ['speed-up', 'speedUp', 'Speed up', 'speedUp', EVM_SPEED_UP_MAY_BE_SENT, EVM_SPEED_UP_RESUBMIT],
  ] as const)(
    'names the %s that may have been sent, also when only wallet-api can say what became of it',
    async (_name, kind, button, method, sentence, hint) => {
      accounts.Ethereum = evmAccountOf('Ethereum', { outgoing: [evmPayment()] });
      const shown = evmReview({ kind, prepareId: 'c-1' });
      mockSend[method].mockImplementation(payment(shown, () => Promise.reject(failure('submit-unknown', { signed }))));
      const page = await open();
      await press(button);
      await press(button);
      expect(screen.getByTestId('passkey-evm-unknown')).toHaveTextContent(`${sentence}${hint}`);
      // The page ended before the submit did: the device has no signed transaction.
      const [key] = await store.keys(EVM_PAYMENTS);
      const { signed: _signed, ...record } = (await store.get<Record<string, unknown>>(EVM_PAYMENTS, key)) ?? {};
      await store.set(EVM_PAYMENTS, key, record);
      await reload(page);
      expect(screen.getByTestId('passkey-evm-unknown')).toHaveTextContent(`${sentence}${EVM_ASK_HINT}`);
      expect(screen.getByTestId('passkey-evm-unknown')).not.toHaveTextContent('The payment may have been sent.');
    },
  );

  // What passkey-desk.tsx does at each of the three ends (passkey-desk.test.tsx), then the next sign-in.
  const END = {
    'the sign-out': () => {
      const asked = endEvmPayments(getOpenPasskey());
      lockWallet('signed-out');
      return asked;
    },
    'another passkey': () => {
      const asked = endEvmPayments(getOpenPasskey());
      setOpenPasskey(undefined);
      return asked;
    },
    'the blocked passkey': () => endEvmPayments(getOpenPasskey()).then(() => setOpenPasskey(undefined)),
  };
  const ends = Object.entries(END);
  async function signInAgain(page: { unmount: () => void }, end: () => Promise<void>, change = {}): Promise<void> {
    page.unmount();
    await act(async () => end());
    await act(async () => setOpenPasskey(sessionOf({ token: 'next', ...change })));
    await open();
  }

  it.each(ends)('still blocks the form after %s and the next sign-in', async (_name, end) => {
    const page = await lost();
    mockSend.outcome.mockRejectedValue(new Error('network'));
    await signInAgain(page, end);
    expectLed();
    expect(screen.getByTestId('passkey-evm-hash')).toHaveTextContent(HASH);
  });

  it.each(ends)('opens the form after %s once wallet-api said that nothing was sent', async (_name, end) => {
    const page = await lost();
    mockSend.outcome.mockRejectedValue(failure('PaymentNotSubmitted'));
    mockSend.release.mockResolvedValue(undefined);
    await signInAgain(page, end);
    expect(mockSend.release).toHaveBeenCalledWith('Ethereum', 'p-1');
    expect(screen.queryByTestId('passkey-evm-unknown')).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('stays with its account through the sign-out of another one in this browser', async () => {
    const page = await lost();
    mockSend.outcome.mockRejectedValue(new Error('network'));
    await signInAgain(page, END['the sign-out'], { accountId: 'another-account' });
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    await signInAgain({ unmount: cleanup }, END['the sign-out'], { token: 'third' });
    expectLed();
  });

  it('blocks the form when its record is damaged, and says that the records cannot be read', async () => {
    await store.set(EVM_PAYMENTS, `account-${count}/p-1`, { cancels: [] });
    await open();
    expect(screen.getByTestId('passkey-evm-assets-failed')).toHaveTextContent(EVM_RECORDS_UNREADABLE);
    expect(screen.queryByTestId('passkey-evm-send')).toBeNull();
  });

  it('blocks the form while the storage cannot be read, after a reload too, and Try again leads to the payment', async () => {
    const page = await lost();
    store.fails = true;
    await reload(page);
    expect(screen.getByTestId('passkey-evm-assets-failed')).toHaveTextContent(EVM_RECORDS_UNREADABLE);
    expect(screen.queryByTestId('passkey-evm-send')).toBeNull();
    await press('Try again');
    expect(screen.getByTestId('passkey-evm-assets-failed')).toHaveTextContent(EVM_RECORDS_UNREADABLE);
    store.fails = false;
    await press('Try again');
    expectLed();
  });

  it('signs nothing when the storage stops to respond during the review', async () => {
    mockSend.send.mockImplementation(payment(evmReview()));
    await open();
    await fill();
    await press('Continue');
    store.fails = true;
    await press('Confirm and send');
    expect(screen.getByTestId('passkey-evm-failure')).toHaveTextContent(EVM_ERROR_RECORDS);
    expect(getEvmProgress()).toBeUndefined();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('has no form in a session that names no account, whose records nothing could keep apart', async () => {
    setOpenPasskey(sessionOf({ accountId: undefined, token: 'no-account' }));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_SESSION);
    expect(screen.queryByTestId('passkey-evm-send')).toBeNull();
  });

  it('of another device blocks the form while wallet-api still sends it, and its state stands above', async () => {
    accounts.Ethereum = evmAccountOf('Ethereum', { outgoing: [evmPayment({ state: 'queued' })], unresolved: true });
    await open();
    expect(screen.getByTestId('passkey-evm-unresolved')).toHaveTextContent(PASSKEY_ERROR_PAYMENT_IN_FLIGHT);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    const state = screen.getByTestId('passkey-evm-outgoing');
    expect(state).toHaveTextContent('Being sent');
    expect(state.compareDocumentPosition(field('Recipient'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    accounts.Ethereum = evmAccountOf('Ethereum', { outgoing: [evmPayment()] });
    await act(async () => publishLiveVersion());
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });
});

// Point 6 of the hard rule on events (CONTRIBUTING.md): a change only the safety poll found is a lost event.
describe('a change of wallet-api’s answers', () => {
  let log: jest.SpyInstance;
  beforeEach(() => {
    log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => log.mockRestore());

  const load = async (polled: boolean) => {
    await act(async () => publishLiveVersion(polled));
    await tick();
  };
  const WAYS = [
    ['logs a lost event when only the safety poll finds', true, [[LOST_LIVE_EVENT]]],
    ['logs nothing when an event announces', false, []],
  ] as const;

  async function submit(end: () => Promise<WalletEvmPayment>): Promise<void> {
    mockSend.send.mockImplementation(payment(evmReview(), end));
    await open();
    await fill();
    await press('Continue');
    await press('Confirm and send');
  }

  describe.each(WAYS)('of the followed payment: %s', (_name, polled, logged) => {
    it.each([
      ['it was sent', async () => evmPayment({ state: 'confirmed' })],
      ['nothing was sent', async () => evmPayment({ state: 'rejected' })],
    ])('that %s, after an unknown outcome', async (_outcome, answer) => {
      mockSend.outcome.mockResolvedValue(evmPayment({ state: 'prepared' }));
      await submit(() => Promise.reject(failure('submit-unknown', { signed })));
      // The same answer once more is no change.
      await load(true);
      expect(log).not.toHaveBeenCalled();
      mockSend.outcome.mockImplementation(answer);
      await load(polled);
      expect(screen.queryByTestId('passkey-evm-unknown')).toBeNull();
      expect(log.mock.calls).toEqual(logged);
    });

    it('that it was not carried out, after Payment sent', async () => {
      mockSend.outcome.mockResolvedValue(evmPayment());
      await submit(async () => evmPayment());
      await load(true);
      expect(log).not.toHaveBeenCalled();
      mockSend.outcome.mockResolvedValue(evmPayment({ state: 'reverted' }));
      await load(polled);
      expect(screen.getByRole('heading', { name: EVM_NOT_CARRIED_OUT })).toBeInTheDocument();
      expect(log.mock.calls).toEqual(logged);
    });
  });

  it('of the followed payment is compared with the answer of the submit', async () => {
    mockSend.outcome.mockRejectedValue(failure('WalletFeatureDisabled', { statusCode: 403 }));
    await submit(async () => evmPayment());
    mockSend.outcome.mockResolvedValue(evmPayment({ state: 'reverted' }));
    await load(true);
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
  });

  describe('of an account', () => {
    const balance = (amount: string) =>
      evmAccountOf('Ethereum', { balances: [{ assetId: 'Ethereum/ETH', amount }] as never });
    const ONE = balance('1000000000000000000');
    const available = () => screen.getByTestId('passkey-evm-available');

    describe.each(WAYS)('%s', (_name, polled, logged) => {
      it.each([
        ['a balance', ONE],
        ['a payment', evmAccountOf('Ethereum', { outgoing: [evmPayment({ state: 'confirmed' })] })],
        [
          'a payment that is still being sent',
          evmAccountOf('Ethereum', { outgoing: [evmPayment()], unresolved: true }),
        ],
      ])('%s', async (_change, next) => {
        accounts.Ethereum = evmAccountOf('Ethereum', { outgoing: [evmPayment()] });
        await open();
        // No news: the same answer, and what the page does not show.
        accounts.Ethereum = evmAccountOf('Ethereum', { outgoing: [evmPayment({ confirmations: 1 })] });
        await load(true);
        expect(log).not.toHaveBeenCalled();
        accounts.Ethereum = next;
        await load(polled);
        expect(log.mock.calls).toEqual(logged);
      });
    });

    it('logs nothing when the safety poll reads the announced change first', async () => {
      await open();
      accounts.Ethereum = new Error('network');
      await load(false);
      accounts.Ethereum = ONE;
      await load(true);
      expect(available()).toHaveTextContent('Available 1 ETH');
      expect(log).not.toHaveBeenCalled();
    });

    it('logs a change only the safety poll finds after a read wallet-api refused', async () => {
      await open();
      accounts.Ethereum = failure('WalletFeatureDisabled', { statusCode: 403 });
      await load(false);
      accounts.Ethereum = ONE;
      await load(true);
      expect(available()).toHaveTextContent('Available 1 ETH');
      expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
    });

    it('is not compared with the account before a new registration', async () => {
      const { register } = await open();
      await register('waiting');
      accounts.Ethereum = failure('WalletFeatureDisabled', { statusCode: 403 });
      await register('confirmed');
      accounts.Ethereum = ONE;
      await load(true);
      expect(available()).toHaveTextContent('Available 1 ETH');
      expect(log).not.toHaveBeenCalled();
    });
  });
});

// Every environment but Production signs for simulated chains (evmSimulated): they never read like the real networks.
describe('on the simulated networks', () => {
  beforeEach(() => {
    mockEnv = 'dev';
  });

  it('says so in the form, in the review and in every name of a network', async () => {
    accounts.Ethereum = evmAccountOf('Ethereum', { outgoing: [evmPayment()] });
    mockSend.send.mockImplementation(payment(evmReview()));
    await open();
    expect(screen.getByTestId('passkey-evm-simulated')).toHaveTextContent(EVM_SIMULATED);
    expect(options('Network')).toEqual(['Ethereum (simulated)']);
    expect(screen.getByTestId('passkey-evm-outgoing')).toHaveTextContent('Ethereum (simulated)');
    await fill();
    await press('Continue');
    expect(screen.getByTestId('passkey-evm-network')).toHaveTextContent('Ethereum (simulated)');
    expect(screen.getByTestId('passkey-evm-simulated')).toHaveTextContent(EVM_SIMULATED);
    await press('Confirm and send');
    expect(screen.getByTestId('passkey-evm-outcome')).toHaveTextContent('Ethereum (simulated)');
  });

  it('names a network the registry does not describe as simulated too', async () => {
    const gone = evmPayment({ network: 'Base', action: { ...evmPayment().action, assetId: 'Base/OLD' } });
    accounts.Ethereum = evmAccountOf('Ethereum', { outgoing: [gone] });
    mockSend.cancelPayment.mockImplementation(payment(evmReview({ kind: 'cancel', network: 'Base' })));
    await open();
    expect(screen.getByRole('listitem')).toHaveTextContent('Base (simulated)');
    await press('Cancel payment');
    expect(screen.getByTestId('passkey-evm-network')).toHaveTextContent('Base (simulated)');
    // The registry does not say in which coin the fee is paid: there is nothing to confirm.
    expect(screen.queryByTestId('passkey-evm-fee')).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel payment' })).toBeDisabled();
  });
});

it('is not marked in Production', async () => {
  await open();
  expect(screen.queryByTestId('passkey-evm-simulated')).toBeNull();
});

it('keeps the reason of a refused payment when the networks are switched off meanwhile', async () => {
  mockSend.send.mockImplementation(payment(evmReview(), () => Promise.reject(failure('submit-refused', { signed }))));
  const { offer } = await open();
  await fill();
  await press('Continue');
  await press('Confirm and send');
  await offer([]);
  expect(screen.getByTestId('passkey-evm-no-assets')).toBeInTheDocument();
  expect(screen.getByTestId('passkey-evm-failure')).toHaveTextContent(PASSKEY_ERROR_NOT_SENT);
});

it.each([
  [403, 'WalletFeatureDisabled'],
  [404, 'EvmNetworkUnknown'],
])('stays a whole page while wallet-api answers %s', async (statusCode, code) => {
  const refused = () => failure(code, { statusCode });
  accounts = { Ethereum: refused(), Polygon: refused() };
  mockSend.send.mockRejectedValue(refused());
  await open();
  expect(screen.getByTestId('passkey-evm-account-failed')).not.toBeEmptyDOMElement();
  await fill();
  await press('Continue');
  expect(screen.getByTestId('passkey-evm-failure')).not.toBeEmptyDOMElement();
  expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
});

describe('the payments on their way', () => {
  const outgoing = (...payments: WalletEvmPayment[]) => {
    accounts.Ethereum = evmAccountOf('Ethereum', { outgoing: payments });
  };

  it('lists one row per payment, with its newest version', () => {
    const rows = evmOnTheWay([
      evmPayment({ prepareId: 's-1', kind: 'speedUp', replaces: 'p-1' }),
      evmPayment(),
      evmPayment({ prepareId: 'c-2', kind: 'cancel', replaces: 'p-2', state: 'queued' }),
      evmPayment({ prepareId: 'p-2' }),
      evmPayment({ prepareId: 'p-3', state: 'confirmed' }),
    ]);
    expect(rows.map((row) => [row.payment.prepareId, row.cancelling])).toEqual([
      ['s-1', false],
      ['c-2', true],
    ]);
  });

  it('speeds a payment up with the fast fee, checked against what this tab kept of it', async () => {
    outgoing(evmPayment());
    mockSend.speedUp.mockImplementation(payment(evmReview({ kind: 'speedUp' })));
    await open();
    expect(screen.getByRole('list')).toHaveTextContent('1.5 ETH');
    expect(screen.getByTestId('passkey-evm-outgoing-status')).toHaveTextContent('Sent, waiting for confirmation');
    await press('Speed up');
    expect(mockSend.speedUp).toHaveBeenCalledWith(
      { network: 'Ethereum', prepareId: 'p-1', kept: undefined, fee: 'fast' },
      expect.any(Function),
    );
    expect(screen.getByText(EVM_SPEED_UP_BODY)).toBeInTheDocument();
    await press('Speed up');
    await press('Done');
    // The next version is checked against the payment this tab just signed.
    mockSend.speedUp.mockClear();
    await press('Speed up');
    expect(mockSend.speedUp.mock.calls[0][0].kept).toEqual(evmReview().payment);
  });

  it('says that the payment changed when another version of it was submitted first', async () => {
    outgoing(evmPayment());
    const taken = () => Promise.reject(failure('submit-refused', { signed, cause: { code: 'NonceTaken' } }));
    mockSend.speedUp.mockImplementation(payment(evmReview({ kind: 'speedUp' }), taken));
    await open();
    await press('Speed up');
    await press('Speed up');
    expect(screen.getByTestId('passkey-evm-failure')).toHaveTextContent(EVM_ERROR_REPLACEMENT_TAKEN);
    expect(screen.getByTestId('passkey-evm-outgoing')).toBeInTheDocument();
  });

  it('says that the original payment is on its way when its cancellation could not be prepared', async () => {
    outgoing(evmPayment());
    mockSend.cancelPayment.mockRejectedValue(failure('PrepareExpired'));
    await open();
    await press('Cancel payment');
    expect(screen.getByTestId('passkey-evm-failure')).toHaveTextContent(EVM_ERROR_REPLACEMENT_NOT_SENT);
  });

  it.each([
    ['speedUp', 'Speed up'],
    ['cancelPayment', 'Cancel payment'],
  ] as const)(
    'says nothing when the password prompt of %s is closed: the original payment goes on',
    async (method, button) => {
      outgoing(evmPayment());
      const kind = method === 'speedUp' ? 'speedUp' : 'cancel';
      mockSend[method].mockImplementation(payment(evmReview({ kind }), () => Promise.reject(confirmationCancelled())));
      await open();
      await press(button);
      await press(button);
      expect(screen.getByTestId('passkey-evm-send')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-evm-failure')).toBeNull();
      expect(screen.getByTestId('passkey-evm-outgoing-status')).toHaveTextContent('Sent, waiting for confirmation');
    },
  );

  it('says that nothing was sent when the password prompt of a new payment is closed', async () => {
    mockSend.send.mockImplementation(payment(evmReview(), () => Promise.reject(confirmationCancelled())));
    await open();
    await fill();
    await press('Continue');
    await press('Confirm and send');
    expect(screen.getByTestId('passkey-evm-failure')).toHaveTextContent(PASSKEY_ERROR_CANCELLED);
  });

  it('cancels a payment, and then offers no speed-up of it', async () => {
    outgoing(evmPayment());
    const shown = evmReview({ kind: 'cancel', summary: { ...evmReview().summary, amount: BigInt(0) } });
    mockSend.cancelPayment.mockImplementation(
      payment(shown, async () => evmPayment({ prepareId: 'c-1', kind: 'cancel', replaces: 'p-1' })),
    );
    await open();
    await press('Cancel payment');
    expect(screen.getByRole('heading', { name: 'Cancel this payment?' })).toBeInTheDocument();
    expect(screen.getByText(EVM_CANCEL_BODY)).toBeInTheDocument();
    // The payment it stops, not the nothing it moves.
    expect(screen.getByTestId('passkey-evm-amount')).toHaveTextContent('1.5 ETH');
    await press('Cancel payment');
    expect(screen.getByRole('heading', { name: EVM_CANCEL_SENT })).toBeInTheDocument();
    await press('Done');
    expect(screen.getByTestId('passkey-evm-outgoing-status')).toHaveTextContent('Cancelling…');
    expect(screen.queryByRole('button', { name: 'Speed up' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel payment' })).toBeInTheDocument();
  });

  // README of @dfx.swiss/wallet, "Limit of that proof": the package does not notice a cancellation wallet-api leaves out.
  it('offers no speed-up of a cancelled payment when wallet-api conceals the cancellation, also after a reload', async () => {
    outgoing(evmPayment());
    mockSend.cancelPayment.mockImplementation(
      payment(evmReview({ kind: 'cancel', prepareId: 'c-1' }), async () =>
        evmPayment({ prepareId: 'c-1', kind: 'cancel', replaces: 'p-1' }),
      ),
    );
    const page = await open();
    expect(screen.getByRole('button', { name: 'Speed up' })).toBeInTheDocument();
    await press('Cancel payment');
    await press('Cancel payment');
    // wallet-api lists the original payment only, and a speed-up of it that it allows.
    outgoing(evmPayment({ prepareId: 's-1', kind: 'speedUp', replaces: 'p-1' }), evmPayment());
    await reload(page);
    expect(screen.getByTestId('passkey-evm-outgoing-status')).toHaveTextContent('Cancelling…');
    expect(screen.getByTestId('passkey-evm-outgoing')).toHaveTextContent(EVM_CANCEL_OPEN);
    expect(screen.queryByRole('button', { name: 'Speed up' })).toBeNull();
    // The payment itself is confirmed first: that is what the page says, not that it was cancelled.
    outgoing(evmPayment({ state: 'confirmed' }));
    await act(async () => publishLiveVersion());
    expect(screen.queryByTestId('passkey-evm-outgoing')).toBeNull();
    expect(screen.getByTestId('passkey-evm-cancelled')).toHaveTextContent(EVM_CANCELLED_TOO_LATE);
  });

  it('knows the cancellation of a payment that was sped up by every version of it', async () => {
    outgoing(evmPayment({ prepareId: 's-1', kind: 'speedUp', replaces: 'p-1' }), evmPayment());
    mockSend.cancelPayment.mockImplementation(
      payment(evmReview({ kind: 'cancel', prepareId: 'c-1' }), async () =>
        evmPayment({ prepareId: 'c-1', kind: 'cancel', replaces: null }),
      ),
    );
    const page = await open();
    await press('Cancel payment');
    await press('Cancel payment');
    // wallet-api leaves out the speed-up and its cancellation.
    outgoing(evmPayment());
    await reload(page);
    expect(screen.getByTestId('passkey-evm-outgoing-status')).toHaveTextContent('Cancelling…');
    expect(screen.queryByRole('button', { name: 'Speed up' })).toBeNull();
  });

  it('says which of the two transactions got into a block', async () => {
    const cancel = (state: WalletEvmPayment['state'], id = '1') =>
      evmPayment({ prepareId: `c-${id}`, kind: 'cancel', replaces: `p-${id}`, state });
    expect(
      evmCancellations([
        evmPayment({ prepareId: 'p-0', state: 'confirmed' }),
        cancel('broadcast'),
        evmPayment(),
        cancel('confirmed', '2'),
        evmPayment({ prepareId: 'p-2', state: 'replaced' }),
        cancel('replaced', '3'),
        evmPayment({ prepareId: 'p-3', state: 'confirmed' }),
        cancel('rejected', '4'),
        evmPayment({ prepareId: 'p-4', state: 'replaced' }),
      ]).map(({ payment: { prepareId }, cancelled }) => [prepareId, cancelled]),
    ).toEqual([
      ['c-2', true],
      ['p-3', false],
    ]);
    outgoing(cancel('confirmed'), evmPayment({ state: 'replaced' }));
    await open();
    expect(screen.getByRole('region', { name: 'Cancellations' })).toHaveTextContent(EVM_CANCELLED);
    expect(screen.getByTestId('passkey-evm-cancelled')).toHaveTextContent('1.5 ETH');
    expect(screen.queryByTestId('passkey-evm-outgoing')).toBeNull();
  });

  it('leaves out the amount of a cancelled payment whose asset the registry no longer lists', async () => {
    outgoing(evmPayment());
    const gone = { ...evmReview().payment, asset: { token: '0x9' } };
    mockSend.cancelPayment.mockImplementation(payment(evmReview({ kind: 'cancel', payment: gone })));
    await open();
    await press('Cancel payment');
    expect(screen.queryByTestId('passkey-evm-amount')).toBeNull();
    expect(screen.getByTestId('passkey-evm-network')).toHaveTextContent('Ethereum');
    await press('Cancel payment');
    expect(screen.getByTestId('passkey-evm-outcome')).not.toHaveTextContent('Amount');
  });

  it('shows wallet-api’s reason where neither is possible, and only the one that is', async () => {
    outgoing(
      evmPayment({
        state: 'queued',
        action: { type: 'transfer', assetId: 'Ethereum/OLD', recipient: RECIPIENT, amount: null } as never,
        speedUp: { possible: false, reason: 'PaymentNotBroadcast' },
        cancel: { possible: false, reason: 'CancelPending' },
      }),
      evmPayment({ prepareId: 'p-2', network: 'Base', speedUp: { possible: false, reason: 'SpeedUpNotPossible' } }),
    );
    loadRegistry.mockResolvedValue({ ...REGISTRY, assets: [registryAsset({ send: false })] });
    await open();
    const [first, second] = screen.getAllByRole('listitem');
    expect(first).toHaveTextContent('Ethereum/OLD');
    expect(first).toHaveTextContent('Being sent');
    expect(within(first).queryAllByRole('button')).toHaveLength(0);
    expect(first).not.toHaveTextContent(EVM_ERROR_FALLBACK);
    expect(
      within(second)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Cancel payment']);
  });
});

describe('the entry on the Send page', () => {
  const entry = (formShown?: boolean) =>
    render(
      <SendPageStepContext.Provider
        value={formShown === undefined ? undefined : ({ formShown } as unknown as SendPageStep)}
      >
        <EvmSendEntry onOpen={onDone} />
      </SendPageStepContext.Provider>,
    );

  it('opens the page, and is gone in a step of the Bitcoin payment', async () => {
    const { unmount } = entry();
    await press('Send on Ethereum & EVM');
    expect(onDone).toHaveBeenCalledTimes(1);
    unmount();
    const second = entry(false);
    expect(screen.getByTestId('passkey-evm-entry')).toBeInTheDocument();
    second.unmount();
    entry(true);
    expect(screen.queryByTestId('passkey-evm-entry')).toBeNull();
  });
});
