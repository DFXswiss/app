// One 2-of-3 wallet of own keys as wallet-api lists it: balance, history, receive address, wallet sheet, a prepared
// payment, the proof of an unconfirmed one and its removal, and how the views follow the session's connection. The
// addresses are derived by the package; the device and wallet-api are replaced.
const mockOpen = jest.fn();
const mockClose = jest.fn(async (..._args: unknown[]) => undefined);
const mockSaveFile = jest.fn();
const mockClient = {
  ultraRegister: jest.fn(),
  ultraChallenge: jest.fn(),
  ultraRemove: jest.fn(),
  ultraDiscard: jest.fn(),
  ultraAccount: jest.fn(),
};
let mockSupport: { supported: boolean; reason?: string } = { supported: true };
let mockSend: Record<string, unknown> = {};

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-GB',
    translate: (_namespace: string, text: string, values: Record<string, string> = {}) =>
      text.replace(/{{(\w+)}}/g, (_match, name: string) => values[name]),
  }),
}));
jest.mock('../contexts/layout.context', () => ({ useLayoutContext: () => undefined }));
jest.mock('../components/home/wallet/passkey-business', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-business'),
  saveFile: (...args: unknown[]) => mockSaveFile(...args),
}));
jest.mock('../hardware/multisig-transport', () => ({
  ...jest.requireActual('../hardware/multisig-transport'),
  openMultisigTransport: (...args: unknown[]) => mockOpen(...args),
  closeMultisigTransport: (...args: unknown[]) => mockClose(...args),
}));
jest.mock('../hardware/platform-support', () => ({
  ...jest.requireActual('../hardware/platform-support'),
  deviceSupport: () => mockSupport,
}));
jest.mock('../components/home/wallet/wallet-client', () => ({ createWalletClient: () => mockClient }));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({ useWalletFeature: () => true }));
jest.mock('../components/home/wallet/passkey-live', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-live'),
  useLiveVersion: () => 0,
}));
// The send view has its own test; here it reports what it holds and takes Back, as the send panel does.
jest.mock('../components/home/wallet/passkey-hardware-multisig-send', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    const { useSendPageStep } = jest.requireActual('../components/home/wallet/passkey-wallet-page');
    mockSend = { ...props, step: useSendPageStep() };
    return <div data-testid="send-view">{(props.wallet as { id: string }).id}</div>;
  },
}));

import { act, render, screen, within } from '@testing-library/react';
import {
  PASSKEY_ERROR_NOT_IN_WALLET,
  PASSKEY_ERROR_WALLET_NOT_LOADED,
} from '../components/home/wallet/passkey-error-text';
import PasskeyHardwareMultisig, { type OwnKeysStart } from '../components/home/wallet/passkey-hardware-multisig';
import { KEYS_CHANGED, useOwnKeys } from '../components/home/wallet/passkey-hardware-multisig-account';
import { setOpenPasskey } from '../components/home/wallet/passkey-session';
import { PROOF_WITH_BITBOX, PROOF_WITH_WALLET } from '../components/home/wallet/passkey-hardware-multisig-proof';
import { NOTHING_SPENDABLE, PREPARED_PAYMENT } from '../components/home/wallet/passkey-hardware-multisig-wallet';
import { UNSUPPORTED_TEXT } from '../hardware/platform-support';
import { DEVICE_ERROR_TEXT } from '../hardware/device-transport';
import type { MultisigDevice } from '../components/home/wallet/passkey-hardware-multisig-device';
import { COMPARE_BEFORE_ADDING, DeviceLine } from '../components/home/wallet/passkey-hardware-multisig-parts';
import { THREE_DEVICES, WITH_WALLET, accountView, bitbox, coded, listed, walletRing } from '../test-utils/multisig';
import { OwnKeysPage, click, openSession, ownKeys, waitingTimers } from '../test-utils/multisig-view';
import {
  type KeySet,
  HARDWARE_OFFLINE,
  RECEIVE_SCANNING,
  RECEIVE_SYNC_ERROR,
  REMOVE_PENDING,
} from '../components/home/wallet/passkey-hardware-multisig-api';
import {
  CHECK_ON_BITBOX,
  DEVICE_SHOWS_OTHER,
  DEVICE_SHOWS_SAME,
} from '../components/home/wallet/passkey-hardware-multisig-receive';

const OLDER = 'Your multisig wallets could not be loaded again. The data shown is older.';
const TXID = 'b'.repeat(64);
const PAYMENT = {
  preparedId: 'prep-1',
  expiresAt: '2099-12-30T13:00:00.000Z',
  destination: 'bc1qto',
  amount: 15000,
  fee: 450,
};
const onLeave = jest.fn();
const onHeld = jest.fn();

type Props = Parameters<typeof OwnKeysPage>[0];

function open(keys = ownKeys([listed(THREE_DEVICES)]), patch: Partial<Props> = {}) {
  const start: OwnKeysStart = { id: 'set-1' };
  let props: Props = { session: openSession(), start, keys, online: true, onHeld, onLeave, ...patch };
  const view = render(<OwnKeysPage {...props} />);
  const show = (next: Partial<Props>) => {
    props = { ...props, ...next };
    view.rerender(<OwnKeysPage {...props} />);
  };
  return { keys, view, show };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockOpen.mockReset();
  mockClient.ultraRemove.mockReset().mockResolvedValue(undefined);
  mockClient.ultraDiscard.mockReset().mockResolvedValue(undefined);
  mockClient.ultraRegister.mockReset().mockResolvedValue({ id: 'set-1' });
  mockClient.ultraChallenge.mockReset().mockImplementation(async (_session, descriptor: string) => ({
    challengeId: 'c1',
    message: `DFX Web Wallet key proof ${descriptor.slice(-8)} ${'0'.repeat(32)}`,
  }));
  mockSupport = { supported: true };
});
afterEach(() => {
  jest.useRealTimers();
  setOpenPasskey(undefined);
});

describe('a wallet of own keys', () => {
  it('shows its balance, what can be sent and its history, and asks no device for it', async () => {
    const history: KeySet['history'] = [
      {
        txid: TXID,
        direction: 'incoming',
        netAmount: 100000,
        confirmed: true,
        height: 899000,
        time: 1798538400,
        confirmations: 1001,
        fee: 200,
      },
    ];
    open(ownKeys([listed(THREE_DEVICES, { history, spendable: 60000 })]));
    expect(screen.getByRole('heading', { name: `Multisig wallet ${THREE_DEVICES.checksum}` })).toHaveFocus();
    expect(screen.getByText('Up to date')).toBeInTheDocument();
    expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.001');
    expect(screen.getByTestId('multisig-spendable')).toHaveTextContent('0.0006');
    expect(screen.getAllByTestId('passkey-history-row')).toHaveLength(1);
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('says that a BitBox02 may still show an earlier request', () => {
    const device = { connecting: { earlierRequest: true }, asked: false } as MultisigDevice;
    render(<DeviceLine device={device} />);
    expect(screen.getByRole('status')).toHaveTextContent(DEVICE_ERROR_TEXT['earlier-request']);
  });

  it('says that nothing can be sent while no coin is confirmed and free', () => {
    open(ownKeys([listed(THREE_DEVICES, { spendable: 0, complete: false })]));
    expect(screen.getByRole('note')).toHaveTextContent(NOTHING_SPENDABLE);
    expect(screen.getByText('Still loading this account')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
  });

  it('offers Send for an empty wallet, and reads an answer without the newer fields', () => {
    const empty = { confirmed: 0, unconfirmed: 0, total: 0 };
    open(ownKeys([listed(THREE_DEVICES, { balance: empty, spendable: undefined, prepared: undefined })]));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  it('says why this browser cannot send, and keeps the rest', () => {
    mockSupport = { supported: false, reason: 'safari' };
    open();
    expect(screen.getByText(UNSUPPORTED_TEXT.safari)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Receive' })).toBeInTheDocument();
  });

  // `unresolvedPayment` of the account is the oldest queued payment of any of its wallets, also of the normal Bitcoin one.
  it('shows a payment on its way only when its own list has it, never the unresolved one of the account', async () => {
    const payment = {
      txid: TXID,
      amount: 1000,
      createdAt: '2026-12-30T10:00:00.000Z',
      status: 'queued',
    } as never;
    const session = openSession();
    let answer = accountView([listed(THREE_DEVICES)], { unresolvedPayment: payment });
    let load!: () => Promise<unknown>;
    const Account = () => {
      const keys = useOwnKeys(session, true);
      load = keys.load;
      const start = { id: 'set-1' };
      return keys.offered ? <OwnKeysPage {...{ session, start, keys, online: true, onHeld, onLeave }} /> : null;
    };
    mockClient.ultraAccount.mockImplementation(async () => answer);
    setOpenPasskey(session);
    render(<Account />);
    await act(async () => undefined);
    const rows = () => screen.queryAllByTestId('passkey-history-row');
    expect(screen.getByTestId('multisig-wallet')).toBeInTheDocument();
    expect(rows()).toHaveLength(0);

    const other = listed(WITH_WALLET, { id: 'set-2', outgoing: [payment] });
    answer = accountView([listed(THREE_DEVICES), other], { unresolvedPayment: payment });
    await act(async () => void (await load()));
    expect(rows()).toHaveLength(0);

    answer = accountView([listed(THREE_DEVICES, { outgoing: [payment] })], { unresolvedPayment: payment });
    await act(async () => void (await load()));
    expect(rows()).toHaveLength(1);
  });

  it('shows the wallet sheet with its keys, to copy and to save', async () => {
    open();
    await click('Wallet sheet');
    expect(screen.getByTestId('multisig-text')).toHaveTextContent(THREE_DEVICES.descriptor);
    expect(within(screen.getByRole('list', { name: 'Keys' })).getAllByRole('listitem')).toHaveLength(3);
    await click('Save as text file');
    const [{ data }, name] = mockSaveFile.mock.calls[0];
    expect(name).toBe(`dfx-multisig-${THREE_DEVICES.checksum}.txt`);
    expect(data).toMatchObject({ type: 'text/plain', size: THREE_DEVICES.descriptor.length + 1 });
    await click('Back');
    expect(screen.getByTestId('multisig-wallet')).toBeInTheDocument();
    await click('Back');
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  describe('a prepared payment', () => {
    const prepared = () => ownKeys([listed(THREE_DEVICES, { prepared: [PAYMENT] })]);

    it('holds the coins until it is discarded', async () => {
      const { keys } = open(prepared());
      expect(screen.getByText(PREPARED_PAYMENT)).toBeInTheDocument();
      expect(screen.getByText('bc1qto')).toBeInTheDocument();
      expect(screen.getByText(/^Prepared until 30 Dec 2099/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
      await click('Discard');
      expect(mockClient.ultraDiscard).toHaveBeenCalledWith(expect.objectContaining({ token: 'token' }), 'prep-1');
      expect(keys.load).toHaveBeenCalledTimes(1);
    });

    it.each(['PrepareNotFound', 'PrepareExpired'])('is over already for %s', async (code) => {
      mockClient.ultraDiscard.mockRejectedValueOnce(coded(code));
      const keys = prepared();
      (keys.load as jest.Mock).mockRejectedValueOnce(coded('x'));
      open(keys);
      await click('Discard');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(keys.load).toHaveBeenCalledTimes(1);
    });

    it.each([['PreparePending'], [undefined]])('stays when wallet-api does not release it (%s)', async (code) => {
      mockClient.ultraDiscard.mockRejectedValueOnce(code ? coded(code) : new Error('network'));
      const { keys, show } = open({
        ...prepared(),
        wallets: [listed(THREE_DEVICES, { prepared: [{ ...PAYMENT, expiresAt: '' }] })],
      });
      await click('Discard');
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(keys.load).not.toHaveBeenCalled();
      // Why it stayed is said of this payment only.
      const next = { ...PAYMENT, preparedId: 'prep-2' };
      show({ keys: ownKeys([listed(THREE_DEVICES, { prepared: [next] })]) });
      expect(screen.getByRole('button', { name: 'Discard' })).toBeEnabled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  // CONTRIBUTING.md, hard rule on events, point 1: wallet-api names the end of a prepared payment, so the overview knows
  // the moment. It reads the account then, repeats that read while it fails (useOwnKeys), and never asks after an answer.
  describe('a prepared payment whose time ends while the overview is open', () => {
    const MINUTE = 60_000;
    const held = (preparedId: string, minutes: number) => ({
      ...PAYMENT,
      preparedId,
      expiresAt: new Date(Date.now() + minutes * MINUTE).toISOString(),
    });
    const holding = (...prepared: KeySet['prepared'] & object) => listed(THREE_DEVICES, { prepared, spendable: 0 });
    const free = () => accountView([listed(THREE_DEVICES)]);
    const reads = () => mockClient.ultraAccount.mock.calls.length;
    const send = () => screen.queryByRole('button', { name: 'Send' });
    const shown = () =>
      [...document.querySelectorAll('[data-prepared]')].map((row) => row.getAttribute('data-prepared'));
    const pass = (ms: number) =>
      act(async () => {
        jest.advanceTimersByTime(ms);
      });

    // The account view as the page of DFX Ultra reads it for the open session; the desk takes the page away with a lock.
    let load!: () => Promise<unknown>;
    function Account({ session, online = true }: { session: ReturnType<typeof openSession>; online?: boolean }) {
      const keys = useOwnKeys(session, online);
      load = keys.load;
      const start = { id: 'set-1' };
      return keys.offered ? <OwnKeysPage {...{ session, start, keys, online, onHeld, onLeave }} /> : null;
    }

    async function openAccount(wallet: KeySet) {
      const session = openSession();
      mockClient.ultraAccount.mockReset().mockResolvedValueOnce(accountView([wallet]));
      setOpenPasskey(session);
      const view = render(<Account session={session} />);
      await act(async () => undefined);
      expect(reads()).toBe(1);
      return view;
    }

    beforeEach(() => {
      jest.useFakeTimers();
    });

    it('is shown until that moment, then gone, and Send is offered as the one new answer says', async () => {
      await openAccount(holding(held('prep-1', 60)));
      mockClient.ultraAccount.mockResolvedValue(free());
      await pass(60 * MINUTE - 1);
      expect(shown()).toEqual(['prep-1']);
      expect(screen.getByText(PREPARED_PAYMENT)).toBeInTheDocument();
      expect(send()).not.toBeInTheDocument();
      expect(reads()).toBe(1);

      await pass(1);
      expect(shown()).toEqual([]);
      expect(screen.queryByText(PREPARED_PAYMENT)).not.toBeInTheDocument();
      expect(screen.queryByText(/^Prepared until/)).not.toBeInTheDocument();
      expect(send()).toBeInTheDocument();
      expect(reads()).toBe(2);
      await pass(24 * 60 * MINUTE);
      expect(reads()).toBe(2);
      expect(waitingTimers()).toBe(0);
    });

    it('holds nothing any more before the answer is there, and offers no Send without it', async () => {
      await openAccount(holding(held('prep-1', 60)));
      let answer!: (account: unknown) => void;
      mockClient.ultraAccount.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      await pass(60 * MINUTE);
      expect(shown()).toEqual([]);
      expect(send()).not.toBeInTheDocument();
      await act(async () => answer(free()));
      expect(send()).toBeInTheDocument();
    });

    it('is followed by the next one: each is read for at its own moment', async () => {
      const [first, second] = [held('prep-1', 30), held('prep-2', 60)];
      await openAccount(holding(second, first));
      mockClient.ultraAccount.mockResolvedValueOnce(accountView([holding(second)])).mockResolvedValue(free());
      await pass(30 * MINUTE);
      expect(shown()).toEqual(['prep-2']);
      expect(send()).not.toBeInTheDocument();
      expect(reads()).toBe(2);
      await pass(30 * MINUTE - 1);
      expect(shown()).toEqual(['prep-2']);
      expect(reads()).toBe(2);
      await pass(1);
      expect(shown()).toEqual([]);
      expect(send()).toBeInTheDocument();
      expect(reads()).toBe(3);
    });

    it('is read for once also when the answer still lists it', async () => {
      const wallet = holding(held('prep-1', 60));
      await openAccount(wallet);
      mockClient.ultraAccount.mockResolvedValue(accountView([wallet]));
      await pass(60 * MINUTE);
      await pass(24 * 60 * MINUTE);
      expect(shown()).toEqual([]);
      expect(reads()).toBe(2);
    });

    it('says that the data is older when that read fails, and repeats it until one answers', async () => {
      await openAccount(holding(held('prep-1', 60)));
      mockClient.ultraAccount.mockRejectedValue(new Error('network'));
      await pass(60 * MINUTE);
      expect(screen.getByRole('alert')).toHaveTextContent(OLDER);
      expect(shown()).toEqual([]);
      expect(send()).not.toBeInTheDocument();
      expect(reads()).toBe(2);
      // Each wait is longer than the one before, up to half a minute, and ends in one read.
      for (const [index, delay] of [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000].entries()) {
        await pass(delay - 1);
        expect(reads()).toBe(index + 2);
        await pass(1);
        expect(reads()).toBe(index + 3);
      }
      expect(screen.getByRole('alert')).toHaveTextContent(OLDER);
      expect(send()).not.toBeInTheDocument();

      mockClient.ultraAccount.mockResolvedValue(free());
      await pass(30_000);
      expect(reads()).toBe(10);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(send()).toBeInTheDocument();
      await pass(24 * 60 * MINUTE);
      expect(reads()).toBe(10);
      expect(waitingTimers()).toBe(0);
    });

    it.each<[string, (view: Awaited<ReturnType<typeof openAccount>>) => void | Promise<void>]>([
      ['the page was left', (view) => view.unmount()],
      ['the session ended', () => setOpenPasskey(undefined)],
      ['the internet was lost', (view) => view.rerender(<Account session={openSession()} online={false} />)],
    ])('is read for no more once %s while that read is repeated', async (_name, end) => {
      const view = await openAccount(holding(held('prep-1', 60)));
      mockClient.ultraAccount.mockRejectedValue(new Error('network'));
      await pass(60 * MINUTE);
      await pass(1000);
      expect(reads()).toBe(3);
      await act(async () => end(view));
      await pass(24 * 60 * MINUTE);
      expect(reads()).toBe(3);
      expect(waitingTimers()).toBe(0);
    });

    it('is read for no more once another read has answered', async () => {
      await openAccount(holding(held('prep-1', 60)));
      mockClient.ultraAccount.mockRejectedValueOnce(new Error('network')).mockResolvedValue(free());
      await pass(60 * MINUTE);
      await act(async () => void (await load()));
      expect(send()).toBeInTheDocument();
      expect(reads()).toBe(3);
      await pass(24 * 60 * MINUTE);
      expect(reads()).toBe(3);
      expect(waitingTimers()).toBe(0);
    });

    it('is read for again also when another view of the wallet was opened after the failure', async () => {
      await openAccount(holding(held('prep-1', 60)));
      mockClient.ultraAccount.mockRejectedValueOnce(new Error('network')).mockResolvedValue(free());
      await pass(60 * MINUTE);
      await click('Wallet sheet');
      await pass(1000);
      expect(reads()).toBe(3);
      await click('Back');
      expect(send()).toBeInTheDocument();
    });

    it.each([
      ['its 404', coded('NotFound', { statusCode: 404 })],
      ['its feature switched off', coded('WalletFeatureDisabled')],
    ])('is read for once when wallet-api answers with %s', async (_name, refusal) => {
      await openAccount(holding(held('prep-1', 60)));
      mockClient.ultraAccount.mockRejectedValue(refusal);
      await pass(60 * MINUTE);
      expect(screen.queryByTestId('multisig-wallet')).not.toBeInTheDocument();
      await pass(24 * 60 * MINUTE);
      expect(reads()).toBe(2);
      expect(waitingTimers()).toBe(0);
    });

    it('is not shown when its time was over before the overview opened, and the account is read once', async () => {
      const wallet = holding(held('prep-1', -1));
      const session = openSession();
      mockClient.ultraAccount
        .mockReset()
        .mockResolvedValueOnce(accountView([wallet]))
        .mockResolvedValue(free());
      setOpenPasskey(session);
      render(<Account session={session} />);
      await act(async () => undefined);
      expect(shown()).toEqual([]);
      expect(send()).toBeInTheDocument();
      expect(reads()).toBe(2);
      expect(waitingTimers()).toBe(0);
    });

    it.each<[string, (view: Awaited<ReturnType<typeof openAccount>>) => void | Promise<void>]>([
      // The wallet sheet reads nothing by itself; Receive reads the account once when it opens (RCV-4).
      ['another view of the wallet was opened', () => click('Wallet sheet')],
      ['the page was left', (view) => view.unmount()],
      [
        'the wallet was locked',
        (view) => {
          setOpenPasskey(undefined);
          view.unmount();
        },
      ],
      ['the wallet was locked and its page still stood', () => setOpenPasskey(undefined)],
    ])('reads nothing once %s before that moment', async (_name, leave) => {
      const view = await openAccount(holding(held('prep-1', 60)));
      await pass(MINUTE);
      await act(async () => leave(view));
      await pass(24 * 60 * MINUTE);
      expect(reads()).toBe(1);
      expect(waitingTimers()).toBe(0);
    });

    it('reads nothing for the session before the open one', async () => {
      const view = await openAccount(holding(held('prep-1', 60)));
      const next = { ...openSession(), token: 'next' };
      mockClient.ultraAccount.mockResolvedValue(free());
      setOpenPasskey(next);
      view.rerender(<Account session={next} />);
      await act(async () => undefined);
      expect(reads()).toBe(2);
      expect(shown()).toEqual([]);
      await pass(24 * 60 * MINUTE);
      expect(reads()).toBe(2);
      expect(mockClient.ultraAccount).toHaveBeenLastCalledWith(next);
      expect(waitingTimers()).toBe(0);
    });
  });

  describe('one that is not confirmed for this account', () => {
    it('shows its balance and its address, sends nothing, and is confirmed with the open wallet', async () => {
      const keys = ownKeys([listed(WITH_WALLET, { bound: false, spendable: 0 })]);
      const { show } = open(keys, { session: openSession(walletRing()) });
      expect(screen.getByTestId('hardware-balance')).toBeInTheDocument();
      expect(screen.queryByTestId('multisig-spendable')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
      expect(screen.queryByRole('note')).not.toBeInTheDocument();
      expect(mockClient.ultraChallenge).not.toHaveBeenCalled();
      // A BitBox02 that does not know the wallet takes it before its proof.
      expect(screen.getByTestId('multisig-compare-keys')).toHaveTextContent(COMPARE_BEFORE_ADDING);
      await click(PROOF_WITH_WALLET);
      expect(keys.load).toHaveBeenCalledTimes(1);
      show({ keys: ownKeys([listed(WITH_WALLET)]) });
      expect(screen.queryByTestId('multisig-proof')).not.toBeInTheDocument();
    });

    it('is confirmed with a BitBox02 without the open wallet, which is told when it is another one', async () => {
      const { keys } = open(ownKeys([listed(WITH_WALLET, { bound: false })]));
      expect(screen.queryByRole('button', { name: PROOF_WITH_WALLET })).not.toBeInTheDocument();
      mockOpen.mockResolvedValueOnce(bitbox(3));
      await click(PROOF_WITH_BITBOX);
      expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_NOT_IN_WALLET);
      const member = bitbox(0);
      mockOpen.mockResolvedValueOnce(member);
      await click(PROOF_WITH_BITBOX);
      expect(member.register).toHaveBeenCalledTimes(1);
      expect(keys.load).toHaveBeenCalledTimes(1);
    });
  });

  describe('its receive address', () => {
    const ADDRESS = THREE_DEVICES.address(0, 0).address;

    it('is the one both sides derive, and any BitBox02 of the wallet checks it', async () => {
      open();
      await click('Receive');
      expect(screen.getByRole('heading', { level: 2, name: 'Receive' })).toHaveFocus();
      expect(screen.getByTestId('multisig-compare-keys')).toHaveTextContent(COMPARE_BEFORE_ADDING);
      expect(document.body).toHaveTextContent(ADDRESS);
      const device = bitbox(1);
      let shown!: (address: string) => void;
      device.showAddress.mockReturnValueOnce(new Promise((resolve) => (shown = resolve)));
      mockOpen.mockResolvedValueOnce(device);
      await click(CHECK_ON_BITBOX);
      expect(screen.getByText('Follow the steps on your BitBox02.')).toBeInTheDocument();
      await act(async () => shown(ADDRESS));
      expect(device.showAddress).toHaveBeenCalledWith(expect.anything(), 0, 0);
      expect(screen.getByText(DEVICE_SHOWS_SAME)).toBeInTheDocument();
    });

    it.each([
      ['another address', (device: ReturnType<typeof bitbox>) => device.showAddress.mockResolvedValueOnce('bc1qother')],
      [
        'a refusal of the package',
        (device: ReturnType<typeof bitbox>) =>
          device.showAddress.mockRejectedValueOnce(coded('hardware-address-mismatch')),
      ],
    ])('is not to be used when the device answers %s', async (_name, prepare) => {
      open();
      await click('Receive');
      const device = bitbox(0);
      prepare(device);
      mockOpen.mockResolvedValueOnce(device);
      await click(CHECK_ON_BITBOX);
      expect(screen.getByText(DEVICE_SHOWS_OTHER)).toBeInTheDocument();
    });

    it('says when the device is part of another wallet, and nothing of a check that was given up', async () => {
      open();
      await click('Receive');
      mockOpen.mockResolvedValueOnce(bitbox(3));
      await click(CHECK_ON_BITBOX);
      expect(screen.getByText(PASSKEY_ERROR_NOT_IN_WALLET)).toBeInTheDocument();
      mockOpen.mockReturnValueOnce(new Promise(() => undefined));
      await click(CHECK_ON_BITBOX);
      expect(screen.getByText('Unlock your BitBox02 and confirm there.')).toBeInTheDocument();
      let resolve!: (signer: unknown) => void;
      await click('Back');
      await click('Receive');
      mockOpen.mockReturnValueOnce(new Promise((done) => (resolve = done)));
      await click(CHECK_ON_BITBOX);
      await click('Back');
      await act(async () => resolve(bitbox(0)));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(mockClose).toHaveBeenCalled();
    });

    // CONTRIBUTING.md, "every event reaches the user in under one second": no timer asks for it.
    it('is missing until wallet-api has read the wallet, shows with its answer, and is asked for by no timer', async () => {
      jest.useFakeTimers();
      const { keys, show } = open(ownKeys([listed(THREE_DEVICES, { receive: null, receiveMissing: 'scanning' })]));
      await click('Receive');
      expect(screen.getByText(RECEIVE_SCANNING)).toBeInTheDocument();
      // RCV-4: opening the view reads the account once; no timer reads it again.
      expect(keys.load).toHaveBeenCalledTimes(1);
      await act(async () => {
        jest.advanceTimersByTime(60 * 60 * 1000);
      });
      expect(keys.load).toHaveBeenCalledTimes(1);
      show({ keys: ownKeys([listed(THREE_DEVICES)]) });
      expect(document.body).toHaveTextContent(ADDRESS);
      const failed = listed(THREE_DEVICES, { receive: null, receiveMissing: 'sync-error' as never });
      show({ keys: ownKeys([failed]) });
      expect(screen.getByText(RECEIVE_SYNC_ERROR)).toBeInTheDocument();
    });

    // RCV-4: without live updates the address changes when the view is opened, so each opening reads the account.
    it('reads the account each time it is opened, and shows the address also when that read fails', async () => {
      const keys = ownKeys([listed(THREE_DEVICES)]);
      (keys.load as jest.Mock).mockRejectedValueOnce(coded('x'));
      open(keys);
      expect(keys.load).not.toHaveBeenCalled();
      await click('Receive');
      expect(keys.load).toHaveBeenCalledTimes(1);
      expect(document.body).toHaveTextContent(ADDRESS);
      await click('Back');
      await click('Receive');
      expect(keys.load).toHaveBeenCalledTimes(2);
    });

    it('shows no check where this browser reaches no BitBox02', async () => {
      mockSupport = { supported: false, reason: 'no-transport' };
      open();
      await click('Receive');
      expect(screen.queryByRole('button', { name: CHECK_ON_BITBOX })).not.toBeInTheDocument();
      expect(screen.getByText(UNSUPPORTED_TEXT['no-transport'])).toBeInTheDocument();
    });
  });

  describe('its removal', () => {
    async function remove(prepare: () => void = () => undefined, keys = ownKeys([listed(THREE_DEVICES)])) {
      prepare();
      const opened = open(keys);
      await click('Remove from this account');
      expect(
        screen.getByText(`Remove Multisig wallet ${THREE_DEVICES.checksum} from this account?`),
      ).toBeInTheDocument();
      await click('Remove');
      return opened;
    }

    it('takes it out of the account and leaves its page', async () => {
      const { keys } = await remove();
      expect(mockClient.ultraRemove).toHaveBeenCalledWith(expect.objectContaining({ token: 'token' }), 'set-1');
      expect(keys.load).toHaveBeenCalledTimes(1);
      expect(onLeave).toHaveBeenCalledTimes(1);
    });

    it('counts as done when the account cannot be read after it', async () => {
      const keys = ownKeys([listed(THREE_DEVICES)]);
      (keys.load as jest.Mock).mockRejectedValue(coded('x'));
      await remove(undefined, keys);
      expect(onLeave).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('counts as done when another device removed it before', async () => {
      await remove(() => mockClient.ultraRemove.mockRejectedValueOnce(coded('DescriptorNotRegistered')));
      expect(onLeave).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a payment that is not final', coded('WalletPaymentPending'), REMOVE_PENDING],
      ['another failure', new Error('network'), 'Something went wrong. Your bitcoin is safe. Please try again.'],
    ])('stays in the account for %s', async (_name, error, text) => {
      await remove(() => mockClient.ultraRemove.mockRejectedValueOnce(error));
      expect(screen.getByRole('alert')).toHaveTextContent(text);
      expect(onLeave).not.toHaveBeenCalled();
      await click('Cancel');
      expect(screen.getByTestId('multisig-wallet')).toBeInTheDocument();
    });

    it('leaves nothing behind when the page was left meanwhile', async () => {
      let resolve!: () => void;
      const opened = await remove(() =>
        mockClient.ultraRemove.mockReturnValueOnce(new Promise<void>((done) => (resolve = done))),
      );
      expect(screen.getByRole('button', { name: 'Removing…' })).toBeDisabled();
      opened.view.unmount();
      await act(async () => resolve());
      expect(onLeave).not.toHaveBeenCalled();
      // It is out of the account: the list is read again.
      expect(opened.keys.load).toHaveBeenCalledTimes(1);
    });
  });
});

describe('the views of own keys', () => {
  it('say that the wallet is loading, and repeat a first load that failed with "Try again"', async () => {
    const { show } = open(ownKeys([]));
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();

    const failed = ownKeys([], { failed: true });
    let fail!: (error: unknown) => void;
    (failed.load as jest.Mock).mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    show({ keys: failed });
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_WALLET_NOT_LOADED);
    await click('Try again');
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await act(async () => fail(coded('x')));
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_WALLET_NOT_LOADED);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(failed.load).toHaveBeenCalledTimes(1);

    // The next answer shows the wallet, whoever asked for it.
    show({ keys: ownKeys([listed(THREE_DEVICES)]) });
    expect(screen.getByTestId('multisig-wallet')).toBeInTheDocument();
  });

  // CONTRIBUTING.md, hard rule on events, point 4: wallet-api compares no key set on request, so no view offers a reload.
  it('offer no reload of what wallet-api has stored, on no view of a wallet that was loaded', async () => {
    const none = () => expect(screen.queryByRole('button', { name: /reload|try again/i })).not.toBeInTheDocument();
    const { show } = open(ownKeys([listed(THREE_DEVICES)], { failed: true }));
    expect(screen.getByRole('alert')).toHaveTextContent(OLDER);
    none();
    await click('Receive');
    expect(screen.getByRole('alert')).toHaveTextContent(OLDER);
    none();
    show({ keys: ownKeys([listed(THREE_DEVICES, { descriptor: 'wsh(…)#abcdefgh' })]) });
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_WALLET_NOT_LOADED);
    none();
  });

  // MS-3: the address of other keys fits them, so nothing of such an answer is shown and no device is asked about it.
  it.each([
    ['its overview', async () => undefined],
    ['its receive address', () => click('Receive')],
    ['its form', () => click('Send')],
  ])('show %s no longer when wallet-api names other keys for the wallet', async (_name, go) => {
    const { show } = open();
    await go();
    show({ keys: ownKeys([], { changed: ['set-1'] }) });
    expect(screen.getByRole('alert')).toHaveTextContent(KEYS_CHANGED);
    expect(screen.queryByTestId('send-view')).not.toBeInTheDocument();
    expect(screen.queryByTestId('multisig-wallet')).not.toBeInTheDocument();
    expect(screen.queryByTestId('multisig-receive')).not.toBeInTheDocument();
    expect(onLeave).not.toHaveBeenCalled();
    show({ keys: ownKeys([listed(THREE_DEVICES)]) });
    expect(screen.queryByText(KEYS_CHANGED)).not.toBeInTheDocument();
  });

  it('close the device that checks an address when wallet-api names other keys for the wallet', async () => {
    const { show } = open();
    await click('Receive');
    const device = bitbox(0);
    device.showAddress.mockReturnValueOnce(new Promise(() => undefined));
    mockOpen.mockResolvedValueOnce(device);
    await click(CHECK_ON_BITBOX);
    show({ keys: ownKeys([], { changed: ['set-1'] }) });
    expect(mockClose).toHaveBeenCalledWith(device);
  });

  it('show nothing of the wallet without internet, and close the device', async () => {
    const { show } = open();
    await click('Receive');
    const device = bitbox(0);
    mockOpen.mockResolvedValueOnce(device);
    await click(CHECK_ON_BITBOX);
    show({ online: false });
    expect(screen.getByRole('status')).toHaveTextContent(HARDWARE_OFFLINE);
    expect(screen.queryByText(THREE_DEVICES.address(0, 0).address)).not.toBeInTheDocument();
    expect(mockClose).toHaveBeenCalledWith(device);
    show({ online: true });
    expect(screen.getByRole('heading', { level: 2, name: 'Receive' })).toBeInTheDocument();
  });

  it('keep the view of a payment on its way without internet, also when the wallet is no longer listed', async () => {
    const { show, keys } = open();
    await click('Send');
    expect(mockSend).toMatchObject({
      load: keys.load,
      wallet: { id: 'set-1' },
      keySet: { checksum: THREE_DEVICES.checksum },
    });
    act(() => (mockSend.onHeld as (held: boolean) => void)(true));
    expect(onHeld).toHaveBeenLastCalledWith(true);
    show({ online: false, keys: ownKeys([]) });
    expect(screen.getByTestId('send-view')).toHaveTextContent('set-1');
    act(() => (mockSend.onHeld as (held: boolean) => void)(false));
    expect(onHeld).toHaveBeenLastCalledWith(false);
    expect(screen.queryByTestId('send-view')).not.toBeInTheDocument();
    expect(onLeave).not.toHaveBeenCalled();
    show({ online: true });
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  describe('follow a fresh answer of wallet-api', () => {
    const none = () => ownKeys([]);
    const unbound = () => ownKeys([listed(THREE_DEVICES, { bound: false })]);

    it('close the form of a wallet that is no longer confirmed, and offer the proof in its place', async () => {
      const { show } = open();
      await click('Send');
      show({ keys: unbound() });
      expect(screen.queryByTestId('send-view')).not.toBeInTheDocument();
      expect(screen.getByTestId('multisig-proof')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
      // Confirmed again it shows its overview, no form nobody asked for.
      show({ keys: ownKeys([listed(THREE_DEVICES)]) });
      expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
    });

    // That the view stays is no permission to sign: the send view is told at once.
    it.each([
      ['is no longer confirmed', unbound, true],
      ['is no longer in the account', none, false],
      ['has other keys', () => ownKeys([], { changed: ['set-1'] }), false],
      ['is no longer offered', () => ownKeys([listed(THREE_DEVICES)], { offered: false }), false],
    ])(
      'keep the form while it holds a payment of a wallet that %s, and let it send no more',
      async (_n, keys, still) => {
        const { show } = open();
        await click('Send');
        expect(mockSend).toMatchObject({ offered: true, listed: true });
        act(() => (mockSend.onHeld as (held: boolean) => void)(true));
        show({ keys: keys() });
        expect(screen.getByTestId('send-view')).toHaveTextContent('set-1');
        expect(mockSend).toMatchObject({ offered: false, listed: still });
      },
    );

    it('offer the proof in place of the form once the payment of a wallet no longer confirmed is over', async () => {
      const { show } = open();
      await click('Send');
      act(() => (mockSend.onHeld as (held: boolean) => void)(true));
      show({ keys: unbound() });
      act(() => (mockSend.onHeld as (held: boolean) => void)(false));
      expect(screen.getByTestId('multisig-proof')).toBeInTheDocument();
    });

    it('hand the sentence of a payment to the page that stays when the wallet left the account', async () => {
      const onEnded = jest.fn();
      const { show } = open(undefined, { onEnded });
      await click('Send');
      act(() => (mockSend.onHeld as (held: boolean) => void)(true));
      onEnded.mockClear();
      show({ keys: none() });
      expect(onLeave).not.toHaveBeenCalled();
      act(() => (mockSend.onEnded as (sentence: string) => void)('It ended.'));
      expect(onEnded.mock.calls).toEqual([['It ended.']]);
      expect(onHeld).toHaveBeenLastCalledWith(false);
      expect(onLeave).toHaveBeenCalledTimes(1);
    });

    it('go back to the list when the wallet is no longer in the account, and close the device', async () => {
      const { show } = open();
      await click('Receive');
      const device = bitbox(0);
      device.showAddress.mockReturnValueOnce(new Promise(() => undefined));
      mockOpen.mockResolvedValueOnce(device);
      await click(CHECK_ON_BITBOX);
      show({ keys: none() });
      expect(mockClose).toHaveBeenCalledWith(device);
      expect(onLeave).toHaveBeenCalledTimes(1);
    });

    it('leave the removal when the answer without the wallet comes before the removal has ended here', async () => {
      const { show } = open();
      await click('Remove from this account');
      mockClient.ultraRemove.mockReturnValueOnce(new Promise(() => undefined));
      await click('Remove');
      show({ keys: none() });
      expect(onLeave).toHaveBeenCalledTimes(1);
    });

    // Each step of a proof that is still to come when the wallet was confirmed on another device, or its page left.
    type Page = ReturnType<typeof open>;
    it.each<[string, (page: Page) => void]>([
      ['another device confirmed the wallet', ({ show }) => show({ keys: ownKeys([listed(THREE_DEVICES)]) })],
      ['the wallet left the account', ({ show }) => show({ keys: none() })],
      ['the page was left', ({ view }) => view.unmount()],
      ['the internet was lost', ({ show }) => show({ online: false })],
    ])('ask a BitBox02 that connects late for nothing once %s', async (_name, leave) => {
      const page = open(unbound());
      let connected!: (signer: unknown) => void;
      mockOpen.mockReturnValueOnce(new Promise((resolve) => (connected = resolve)));
      await click(PROOF_WITH_BITBOX);
      const signal = mockOpen.mock.calls[0][0].signal as AbortSignal;
      expect(signal.aborted).toBe(false);
      act(() => leave(page));
      expect(signal.aborted).toBe(true);
      const late = bitbox(0);
      await act(async () => connected(late));
      expect(mockClose).toHaveBeenCalledWith(late);
      expect(late.register).not.toHaveBeenCalled();
      expect(late.signKeyProof).not.toHaveBeenCalled();
      expect(mockClient.ultraChallenge).not.toHaveBeenCalled();
    });

    it('bind nothing with a proof the BitBox02 gives after its view was left', async () => {
      const page = open(unbound());
      const device = bitbox(0);
      let sign!: (proof: unknown) => void;
      device.signKeyProof.mockReturnValueOnce(new Promise((resolve) => (sign = resolve as never)));
      mockOpen.mockResolvedValueOnce(device);
      await click(PROOF_WITH_BITBOX);
      expect(device.signKeyProof).toHaveBeenCalledTimes(1);
      act(() => page.view.unmount());
      expect(mockClose).toHaveBeenCalledWith(device);
      await act(async () => sign({ fingerprint: 'x', signature: 'late' }));
      expect(mockClient.ultraRegister).not.toHaveBeenCalled();
    });

    it('ask the BitBox02 for no proof when the request for its message is answered after the view was left', async () => {
      const page = open(unbound());
      let answer!: (challenge: unknown) => void;
      mockClient.ultraChallenge.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      const device = bitbox(0);
      mockOpen.mockResolvedValueOnce(device);
      await click(PROOF_WITH_BITBOX);
      act(() => page.view.unmount());
      await act(async () => answer({ challengeId: 'c1', message: 'x' }));
      expect(device.signKeyProof).not.toHaveBeenCalled();
      expect(mockClient.ultraRegister).not.toHaveBeenCalled();
    });
  });

  it('say how the payment ended that the lost internet stopped, and offer it with Discard back online', async () => {
    const { show } = open();
    await click('Send');
    act(() => (mockSend.onHeld as (held: boolean) => void)(true));
    show({ online: false });
    act(() => (mockSend.onHeld as (held: boolean) => void)(false));
    act(() => (mockSend.onEnded as (sentence: string) => void)('It ended.'));
    expect(screen.getByRole('alert')).toHaveTextContent('It ended.');
    expect(screen.getByRole('status')).toHaveTextContent(HARDWARE_OFFLINE);
    show({ online: true, keys: ownKeys([listed(THREE_DEVICES, { prepared: [PAYMENT] })]) });
    expect(screen.getByRole('alert')).toHaveTextContent('It ended.');
    expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument();
    await click('Receive');
    expect(screen.queryByText('It ended.')).not.toBeInTheDocument();
    show({ online: false });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('give Back to a step of the send view and take it again after it', async () => {
    open();
    await click('Send');
    const { setBack } = mockSend.step as { setBack: (handler?: () => void) => void };
    const own = jest.fn();
    act(() => setBack(own));
    await click('Back');
    expect(own).toHaveBeenCalledTimes(1);
    act(() => setBack(undefined));
    await click('Back');
    expect(screen.getByTestId('multisig-wallet')).toBeInTheDocument();
    await click('Send');
    act(() => (mockSend.onDone as () => void)());
    expect(screen.getByTestId('multisig-wallet')).toBeInTheDocument();
  });

  it('stand without the page of the wallet around them', () => {
    render(
      <PasskeyHardwareMultisig
        session={openSession()}
        keys={ownKeys([listed(THREE_DEVICES)])}
        online
        start={{ id: 'set-1' }}
        onHeld={onHeld}
        onEnded={jest.fn()}
        onLeave={onLeave}
      />,
    );
    expect(screen.getByTestId('multisig-wallet')).toBeInTheDocument();
  });
});
