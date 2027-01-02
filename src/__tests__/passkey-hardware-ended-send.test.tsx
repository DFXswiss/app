// What `/wallet/hardware` says of a payment the lock or the lost internet ended, with the page and its send view as they
// are and the send of the wallet client as it follows the session. Only the panel and the package's BitcoinSend are
// replaced. The sentence "Nothing was sent" may speak of the payment that was ended, and never of one that was sent.
const mockSend = jest.fn();
let mockPanel: Record<string, unknown> = {};
let mockWalletApi: Record<string, unknown> = {};

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../contexts/layout.context', () => ({ useLayoutContext: () => undefined }));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: () => mockWalletApi }));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-wallet-features'),
  useWalletFeature: (name: string) => name === 'hardwareWallets',
  useWalletFeatureState: () => 'on',
}));
jest.mock('../components/home/wallet/passkey-live', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-live'),
  useLiveVersion: () => 0,
  usePasskeyLiveUpdates: () => undefined,
}));
jest.mock('../components/home/wallet/passkey-hardware-payment', () => ({
  sendFromDevice: (...args: unknown[]) => mockSend(...args),
  resubmitFromDevice: jest.fn(),
}));
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-transfer'),
  PasskeySendPanel: (props: Record<string, unknown>) => {
    mockPanel = props;
    return null;
  },
}));
jest.mock('@dfx.swiss/wallet', () => ({
  ...jest.requireActual('@dfx.swiss/wallet'),
  BitcoinSend: function BitcoinSend() {
    return { end: jest.fn(), submit: jest.fn() };
  },
}));
jest.mock('../hardware/device-transport', () => ({
  ...jest.requireActual('../hardware/device-transport'),
  openDeviceTransport: async () => ({
    account: () => ({
      originKey: () =>
        "[f23a9c01/84'/0'/0']xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V",
    }),
  }),
  closeDeviceTransport: async () => undefined,
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import PasskeyHardwarePage from '../components/home/wallet/passkey-hardware-page';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import type { DeviceSend } from '../components/home/wallet/wallet-client';
import { FeatureFlags } from '../config/feature-flags';

// Send needs IndexedDB, which jsdom does not have. `fake-indexeddb` runs its steps with setImmediate; as microtasks they
// are done when `act` ends.
const setImmediate = (step: () => void) => void Promise.resolve().then(step);
Object.assign(globalThis, { indexedDB: new IDBFactory(), IDBKeyRange, setImmediate });

const SENTENCE = 'This payment can no longer be signed. Nothing was sent. Please start it again.';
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
  addresses: [
    {
      blockchain: 'Bitcoin',
      address: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
      chain: 0,
      index: 0,
      syncing: false,
    },
  ],
};
const CHROME = {
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  hid: {},
  usb: {},
};
const coded = (code: string) => Object.assign(new Error(code), { code });
const open = (token = 'token'): OpenPasskey => ({ token, credentialId: 'AQID', bitcoinNetwork: 'mainnet' });
const flags = { data: FeatureFlags.walletDataCentral };

async function connection(online: boolean): Promise<void> {
  await act(async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: online });
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  });
}
const lock = () => act(async () => setOpenPasskey(undefined));

// Payments that wait for the device until they are ended, as BitcoinSend answers them.
const waits = (send: DeviceSend) =>
  new Promise((_, reject) => send.ended.addEventListener('abort', () => reject(coded('sign-check-refused'))));

const flush = () => act(async () => undefined);

function start(): Promise<unknown> {
  let outcome!: Promise<unknown>;
  act(() => {
    const send = mockPanel.send as (input: unknown, confirm: () => Promise<boolean>) => Promise<unknown>;
    outcome = send({ destination: 'bc1q', amount: '1', feeRate: 'fast' }, async () => true).catch((error) => error);
  });
  return outcome;
}

async function openSend(): Promise<void> {
  const account = await screen.findByRole('button', { name: /Bitcoin account/ });
  await act(async () => fireEvent.click(account));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
}

async function giveUp(): Promise<void> {
  mockSend.mockImplementationOnce(waits);
  void start();
  await flush();
  await act(async () => (mockPanel.signing as { onBack: () => void }).onBack());
}

async function sent(): Promise<void> {
  mockSend.mockResolvedValueOnce({ txid: 'a'.repeat(64) });
  const outcome = start();
  await flush();
  await outcome;
}

beforeEach(async () => {
  jest.clearAllMocks();
  FeatureFlags.walletDataCentral = false;
  mockWalletApi = {
    getWallets: async () => ({ items: [WALLET] }),
    getBitcoinAccount: async () => ({ balance: { confirmed: 1, unconfirmed: 0, total: 1 }, history: [] }),
    getBitcoinFees: jest.fn(),
    getBtcValue: jest.fn(),
  };
  setOpenPasskey(open());
  render(<PasskeyHardwarePage platform={CHROME} />);
  await openSend();
});

afterEach(async () => {
  await connection(true);
  await lock();
});

afterAll(() => {
  FeatureFlags.walletDataCentral = flags.data;
});

describe('the sentence of a payment the lock or the lost internet ended', () => {
  it.each([
    ['locked', lock],
    ['offline', () => connection(false)],
  ])('stands on the page when the running payment is %s', async (_name, happen) => {
    mockSend.mockImplementationOnce(waits);
    void start();
    await flush();
    await happen();
    expect(screen.getByText(SENTENCE)).toBeInTheDocument();
  });

  it.each([
    ['locked', lock],
    ['offline', () => connection(false)],
  ])('says nothing after: given up with Back, the next one sent, then %s', async (_name, happen) => {
    await giveUp();
    await sent();
    await happen();
    expect(screen.queryByText(SENTENCE)).not.toBeInTheDocument();
  });

  it('says nothing after: given up with Back, then locked', async () => {
    await giveUp();
    await lock();
    expect(screen.queryByText(SENTENCE)).not.toBeInTheDocument();
  });

  it('says nothing after: ended offline, online again, the next one sent, then locked', async () => {
    mockSend.mockImplementationOnce(waits);
    void start();
    await flush();
    await connection(false);
    expect(screen.getByText(SENTENCE)).toBeInTheDocument();
    await connection(true);
    expect(mockPanel.send).toBeDefined();
    await sent();
    await lock();
    expect(screen.queryByText(SENTENCE)).not.toBeInTheDocument();
  });

  it.each([
    ['was sent', () => Promise.resolve({ txid: 'a'.repeat(64) })],
    ['may have been sent', () => Promise.reject(coded('submit-unknown'))],
  ])('says nothing of a payment that was locked during its submit and %s', async (_name, answer) => {
    let settle!: () => void;
    mockSend.mockImplementationOnce(() => new Promise((resolve) => (settle = () => resolve(answer()))));
    const outcome = start();
    await flush();
    await lock();
    await act(async () => settle());
    await outcome;
    expect(screen.queryByText(SENTENCE)).not.toBeInTheDocument();
  });

  it('ends the payment that runs when an earlier one gets its wallet list late', async () => {
    let late!: (value: unknown) => void;
    const list = mockWalletApi.getWallets;
    mockWalletApi.getWallets = () => new Promise((resolve) => (late = resolve));
    void start();
    await flush();
    mockWalletApi.getWallets = list;
    mockSend.mockImplementation(waits);
    void start();
    await flush();
    const [running] = mockSend.mock.calls[0] as [DeviceSend];
    await act(async () => late({ items: [WALLET] }));
    expect(mockSend).toHaveBeenCalledTimes(1);
    await lock();
    expect(running.ended.aborted).toBe(true);
  });
});
