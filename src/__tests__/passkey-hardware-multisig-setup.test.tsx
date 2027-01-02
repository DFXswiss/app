// How a 2-of-3 wallet of own keys comes into the account: the setup with three BitBox02 (configuration C) or with two and
// the open wallet (B), an existing descriptor, and the proof that binds it. The keys, the descriptor and the proof of the
// open wallet are those of the package; the devices and wallet-api are replaced.
const mockOpen = jest.fn();
const mockClose = jest.fn(async (..._args: unknown[]) => undefined);
const mockClient = { ultraRegister: jest.fn(), ultraChallenge: jest.fn() };
let mockSupport: { supported: boolean; reason?: string } = { supported: true };

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-GB',
    translate: (_namespace: string, text: string, values: Record<string, string> = {}) =>
      text.replace(/{{(\w+)}}/g, (_match, name: string) => values[name]),
  }),
}));
jest.mock('../contexts/layout.context', () => ({ useLayoutContext: () => undefined }));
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

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  PASSKEY_ERROR_DEVICE_REPEATED,
  PASSKEY_ERROR_DEVICE_SIGNED,
  PASSKEY_ERROR_KEYS_OF_ONE_DEVICE,
  PASSKEY_ERROR_MULTISIG_LIMIT,
  PASSKEY_ERROR_MULTISIG_ONLY,
  PASSKEY_ERROR_NOT_IN_WALLET,
  PASSKEY_ERROR_PROOF_INVALID,
  PASSKEY_ERROR_SECOND_PROOF,
} from '../components/home/wallet/passkey-error-text';
import type { OwnKeysStart } from '../components/home/wallet/passkey-hardware-multisig';
import {
  PROOF_WHY,
  PROOF_WITH_BITBOX,
  PROOF_WITH_WALLET,
} from '../components/home/wallet/passkey-hardware-multisig-proof';
import {
  COMPARE_KEYS,
  NOT_CONFIRMED,
  REGISTER_BITBOX,
} from '../components/home/wallet/passkey-hardware-multisig-setup';
import { UNSUPPORTED_TEXT } from '../hardware/platform-support';
import {
  DEVICE_KEYS,
  THREE_DEVICES,
  WALLET_KEY,
  WITH_WALLET,
  bitbox,
  coded,
  listed,
  walletRing,
} from '../test-utils/multisig';
import { OwnKeysPage, click, openSession, ownKeys, waitingTimers } from '../test-utils/multisig-view';
import { SECOND_DECLINED, originKey } from '../components/home/wallet/passkey-hardware-multisig-api';
import {
  CHECK_WALLET_KEY,
  COMPARE_BEFORE_ADDING,
  SHEET_WHY,
} from '../components/home/wallet/passkey-hardware-multisig-parts';
import { DEVICE_ERROR_TEXT } from '../hardware/device-transport';

const CONNECT = 'Connect BitBox02';
const challenge = (id: string, checksum: string) => ({
  challengeId: id,
  message: `DFX Web Wallet key proof ${checksum} ${'0'.repeat(32)}`,
  expiresAt: '2026-12-30T12:05:00.000Z',
});
const onLeave = jest.fn();

function open(start: OwnKeysStart, session = openSession(), keys = ownKeys([])) {
  const props = { session, start, keys, online: true, onHeld: jest.fn(), onLeave };
  const view = render(<OwnKeysPage {...props} />);
  return { keys, view, show: (next: typeof keys) => view.rerender(<OwnKeysPage {...props} keys={next} />) };
}

/** Connects the next BitBox02 for the button `name`, and answers its stand-in. */
async function plug(position: number, name = CONNECT) {
  const device = bitbox(position);
  mockOpen.mockResolvedValueOnce(device);
  await click(name);
  return device;
}

const alert = () => screen.getByRole('alert');

beforeEach(() => {
  jest.clearAllMocks();
  mockOpen.mockReset();
  mockClient.ultraRegister.mockReset().mockResolvedValue({ id: 'set-1' });
  mockClient.ultraChallenge.mockReset();
  mockClient.ultraChallenge.mockImplementation(async (_session, descriptor: string) =>
    challenge(`c${mockClient.ultraChallenge.mock.calls.length}`, descriptor.slice(-8)),
  );
  mockSupport = { supported: true };
});

describe('a new wallet of three BitBox02', () => {
  async function readAll(): Promise<void> {
    await plug(0);
    await plug(1);
    await plug(2);
  }

  // The third one is connected already; each other one is connected once more.
  async function registerAll(): Promise<void> {
    await click(REGISTER_BITBOX);
    await plug(0);
    await plug(1);
  }

  it('reads one device after the other, has each take the wallet, stores and binds it and shows the sheet', async () => {
    const { keys, show } = open('three-devices');
    expect(screen.getByRole('heading', { name: 'Three BitBox02' })).toHaveFocus();
    expect(screen.getByText('0 of 3 BitBox02 read')).toBeInTheDocument();
    await plug(0);
    expect(screen.getByText('1 of 3 BitBox02 read')).toBeInTheDocument();
    expect(mockClose).toHaveBeenCalledTimes(1);
    await plug(1);
    await plug(2);

    // The keys to compare on the devices, in the order of the descriptor.
    expect(screen.getByRole('heading', { name: `Multisig wallet ${THREE_DEVICES.checksum}` })).toHaveFocus();
    expect(screen.getByText(COMPARE_KEYS)).toBeInTheDocument();
    const list = within(screen.getByRole('list', { name: 'Keys' }));
    expect(list.getAllByRole('listitem').map((row) => row.getAttribute('data-key'))).toEqual(
      THREE_DEVICES.keys.map(({ fingerprint }) => fingerprint),
    );
    expect(list.getByText(originKey(DEVICE_KEYS[1]))).toBeInTheDocument();
    expect(mockClose).toHaveBeenCalledTimes(2);

    await click(REGISTER_BITBOX);
    expect(mockOpen).toHaveBeenCalledTimes(3);
    expect(list.getAllByText(/Added/)).toHaveLength(1);
    const first = await plug(0);
    expect(first.register).toHaveBeenCalledTimes(1);
    expect(mockClient.ultraRegister).not.toHaveBeenCalled();
    const last = await plug(1);

    // Stored without a proof first, then bound with the one of the BitBox02 that is still connected.
    const session = expect.objectContaining({ token: 'token' });
    expect(last.signKeyProof).toHaveBeenCalledWith(
      expect.objectContaining({ descriptor: THREE_DEVICES.descriptor }),
      expect.stringMatching(new RegExp(`^DFX Web Wallet key proof ${THREE_DEVICES.checksum} `)),
    );
    expect(mockClient.ultraRegister.mock.calls).toEqual([
      [session, THREE_DEVICES.descriptor],
      [
        session,
        THREE_DEVICES.descriptor,
        { challengeId: 'c1', proofs: [{ fingerprint: DEVICE_KEYS[1].fingerprint, signature: 'proof-1' }] },
      ],
    ]);
    expect(mockOpen).toHaveBeenCalledTimes(5);
    expect(keys.load).toHaveBeenCalledTimes(2);

    expect(screen.getByRole('heading', { name: 'Your wallet sheet' })).toHaveFocus();
    expect(screen.getByText(SHEET_WHY)).toBeInTheDocument();
    expect(screen.getByTestId('multisig-text')).toHaveTextContent(THREE_DEVICES.descriptor);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    await click('Done');
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    show(ownKeys([listed(THREE_DEVICES)]));
    expect(screen.getByTestId('multisig-wallet')).toHaveAttribute('data-key-set', 'set-1');
  });

  it('refuses a device it has read, and a device that answers no public key, and keeps the keys read before', async () => {
    open('three-devices');
    await plug(0);
    await plug(0);
    expect(alert()).toHaveTextContent(PASSKEY_ERROR_DEVICE_REPEATED);
    const broken = bitbox(1);
    broken.key.mockReturnValue(undefined);
    mockOpen.mockResolvedValueOnce(broken);
    await click(CONNECT);
    expect(alert()).toBeInTheDocument();
    expect(alert()).not.toHaveTextContent(PASSKEY_ERROR_DEVICE_REPEATED);
    expect(mockClose).toHaveBeenLastCalledWith(broken);
    expect(screen.getByText('1 of 3 BitBox02 read')).toBeInTheDocument();
    await plug(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('2 of 3 BitBox02 read')).toBeInTheDocument();
  });

  it('shows the pairing code and what to do on the device while it connects', async () => {
    let resolve!: (signer: unknown) => void;
    mockOpen.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    open('three-devices');
    await click(CONNECT);
    expect(screen.getByText('Unlock your BitBox02 and confirm there.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: CONNECT })).toBeDisabled();
    act(() => mockOpen.mock.calls[0][0].onPairingCode('ABCD EFGH'));
    expect(
      screen.getByText('Check that your device shows this pairing code, then confirm it there: ABCD EFGH'),
    ).toBeInTheDocument();
    await act(async () => resolve(bitbox(0)));
    expect(screen.getByText('1 of 3 BitBox02 read')).toBeInTheDocument();
  });

  it('has every device take the wallet once, and only the devices of the wallet', async () => {
    open('three-devices');
    await readAll();
    await click(REGISTER_BITBOX);
    await plug(2);
    expect(alert()).toHaveTextContent(PASSKEY_ERROR_DEVICE_REPEATED);
    const stranger = await plug(3);
    expect(alert()).toHaveTextContent(PASSKEY_ERROR_NOT_IN_WALLET);
    expect(stranger.register).not.toHaveBeenCalled();
    expect(mockClient.ultraRegister).not.toHaveBeenCalled();
  });

  // Declined on the device: a stand-in, the published simulator cannot decline (docs/own-key-wallets.md, proof 6).
  it('says that a device declined and asks the same one again', async () => {
    open('three-devices');
    await plug(0);
    await plug(1);
    const last = bitbox(2);
    let decline!: (error: unknown) => void;
    last.register.mockReturnValueOnce(new Promise((_, reject) => (decline = reject)));
    mockOpen.mockResolvedValueOnce(last);
    await click(CONNECT);
    await click(REGISTER_BITBOX);
    expect(screen.getByRole('status')).toHaveTextContent('Follow the steps on your BitBox02.');
    await act(async () => decline(coded('hardware-cancelled', { device: 'bitbox02' })));
    expect(alert()).toHaveTextContent(DEVICE_ERROR_TEXT.declined);
    await click(REGISTER_BITBOX);
    expect(last.register).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Added/)).toBeInTheDocument();
  });

  it('stores the wallet again on Try again, and says why it was not stored', async () => {
    mockClient.ultraRegister.mockRejectedValueOnce(coded('TooManyDescriptors', { statusCode: 409 }));
    open('three-devices');
    await readAll();
    await registerAll();
    expect(alert()).toHaveTextContent(PASSKEY_ERROR_MULTISIG_LIMIT);
    let resolve!: (answer: unknown) => void;
    mockClient.ultraRegister.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    await click('Try again');
    expect(screen.getByRole('status')).toHaveTextContent('Saving the wallet…');
    await act(async () => resolve({ id: 'set-1' }));
    expect(screen.getByRole('heading', { name: 'Your wallet sheet' })).toBeInTheDocument();
  });

  it('leaves the wallet unconfirmed on Not now, and says so', async () => {
    open('three-devices');
    await readAll();
    await click(REGISTER_BITBOX);
    await plug(0);
    const last = bitbox(1);
    last.signKeyProof.mockRejectedValueOnce(coded('hardware-device-error'));
    mockOpen.mockResolvedValueOnce(last);
    await click(CONNECT);
    expect(alert()).toHaveTextContent(DEVICE_ERROR_TEXT.failed);
    await click('Not now');
    expect(screen.getByRole('note')).toHaveTextContent(NOT_CONFIRMED);
    expect(mockClient.ultraRegister).toHaveBeenCalledTimes(1);
    expect(mockClose).toHaveBeenLastCalledWith(last);
  });

  // The set is another account's: it comes here only with the proofs of two keys.
  it('moves a wallet of another account with a second key, and leaves without one when that is not given', async () => {
    mockClient.ultraRegister.mockRejectedValueOnce(coded('DescriptorRegisteredElsewhere', { statusCode: 409 }));
    mockClient.ultraRegister.mockRejectedValueOnce(coded('SecondProofRequired', { statusCode: 409 }));
    const { keys } = open('three-devices');
    await readAll();
    await registerAll();
    expect(keys.load).not.toHaveBeenCalled();
    expect(screen.getByText(PASSKEY_ERROR_SECOND_PROOF)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    const again = await plug(1, PROOF_WITH_BITBOX);
    expect(alert()).toHaveTextContent(PASSKEY_ERROR_DEVICE_SIGNED);
    expect(again.signKeyProof).not.toHaveBeenCalled();
    await click('Not now');
    // Nothing of it is in this account.
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    await click('Done');
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('sends both proofs of one request, and starts over when wallet-api refuses them', async () => {
    mockClient.ultraRegister
      .mockRejectedValueOnce(coded('DescriptorRegisteredElsewhere', { statusCode: 409 }))
      .mockRejectedValueOnce(coded('SecondProofRequired', { statusCode: 409 }))
      .mockRejectedValueOnce(coded('ProofInvalid', { statusCode: 400 }))
      .mockResolvedValueOnce({ id: 'set-1' });
    const { keys } = open('three-devices');
    await readAll();
    await registerAll();
    await plug(0, PROOF_WITH_BITBOX);
    expect(mockClient.ultraChallenge).toHaveBeenCalledTimes(1);
    expect(mockClient.ultraRegister.mock.calls[2][2]).toEqual({
      challengeId: 'c1',
      proofs: [1, 0].map((position) => ({
        fingerprint: DEVICE_KEYS[position].fingerprint,
        signature: `proof-${position}`,
      })),
    });
    expect(alert()).toBeInTheDocument();
    expect(screen.getByText(PROOF_WHY)).toBeInTheDocument();
    await plug(0, PROOF_WITH_BITBOX);
    expect(mockClient.ultraRegister.mock.calls[3][2]).toMatchObject({ challengeId: 'c2', proofs: [expect.anything()] });
    expect(keys.load).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: 'Your wallet sheet' })).toBeInTheDocument();
  });

  // The request of wallet-api has a lifetime the view knows: with it a first signature ends, whatever is open then.
  describe('a proof whose request ends', () => {
    const LIFETIME = 5 * 60 * 1000;
    const pass = (ms: number) =>
      act(async () => {
        jest.advanceTimersByTime(ms);
      });

    beforeEach(() => {
      jest.useFakeTimers();
      mockClient.ultraChallenge.mockImplementation(async (_session, descriptor: string) => ({
        ...challenge(`c${mockClient.ultraChallenge.mock.calls.length}`, descriptor.slice(-8)),
        expiresAt: new Date(Date.now() + LIFETIME).toISOString(),
      }));
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    // The first BitBox02 has signed, and wallet-api asks for a second key.
    async function firstSigned(): Promise<ReturnType<typeof open>> {
      mockClient.ultraRegister
        .mockRejectedValueOnce(coded('DescriptorRegisteredElsewhere', { statusCode: 409 }))
        .mockRejectedValueOnce(coded('SecondProofRequired', { statusCode: 409 }));
      const page = open('three-devices');
      await readAll();
      await registerAll();
      return page;
    }

    it('drops the first signature at that moment, says so, and asks both keys for a new request', async () => {
      await firstSigned();
      await pass(LIFETIME - 1);
      expect(screen.getByText(PASSKEY_ERROR_SECOND_PROOF)).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await pass(1);
      expect(screen.queryByText(PASSKEY_ERROR_SECOND_PROOF)).not.toBeInTheDocument();
      expect(alert()).toHaveTextContent(PASSKEY_ERROR_PROOF_INVALID);
      expect(screen.getByText(PROOF_WHY)).toBeInTheDocument();

      // The key that signed first may sign first again.
      mockClient.ultraRegister.mockRejectedValueOnce(coded('SecondProofRequired', { statusCode: 409 }));
      await plug(1, PROOF_WITH_BITBOX);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(mockClient.ultraRegister.mock.calls[2][2]).toMatchObject({ challengeId: 'c2', proofs: [{}] });
      await plug(0, PROOF_WITH_BITBOX);
      expect(mockClient.ultraRegister.mock.calls[3][2]).toMatchObject({ challengeId: 'c2', proofs: [{}, {}] });
      expect(screen.getByRole('heading', { name: 'Your wallet sheet' })).toBeInTheDocument();
      expect(waitingTimers()).toBe(0);
    });

    it('ends the request on the second BitBox02 with it, and closes the device', async () => {
      await firstSigned();
      const second = bitbox(0);
      second.signKeyProof.mockReturnValueOnce(new Promise(() => undefined));
      mockOpen.mockResolvedValueOnce(second);
      await click(PROOF_WITH_BITBOX);
      expect(screen.getByText('Follow the steps on your BitBox02.')).toBeInTheDocument();
      await pass(LIFETIME);
      expect(mockClose).toHaveBeenLastCalledWith(second);
      expect(alert()).toHaveTextContent(PASSKEY_ERROR_PROOF_INVALID);
      expect(screen.getByRole('button', { name: PROOF_WITH_BITBOX })).toBeEnabled();
      expect(mockClient.ultraRegister).toHaveBeenCalledTimes(2);
    });

    it('keeps no first signature wallet-api takes only after that moment', async () => {
      let refuse!: (error: unknown) => void;
      mockClient.ultraRegister
        .mockRejectedValueOnce(coded('DescriptorRegisteredElsewhere', { statusCode: 409 }))
        .mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
      open('three-devices');
      await readAll();
      await registerAll();
      await pass(LIFETIME);
      await act(async () => refuse(coded('SecondProofRequired', { statusCode: 409 })));
      expect(alert()).toHaveTextContent(PASSKEY_ERROR_PROOF_INVALID);
      expect(screen.getByText(PROOF_WHY)).toBeInTheDocument();
    });

    it('says nothing where no key has signed: the next proof takes a new request', async () => {
      open('three-devices');
      await readAll();
      await click(REGISTER_BITBOX);
      await plug(0);
      const last = bitbox(1);
      last.signKeyProof.mockRejectedValueOnce(coded('hardware-device-error'));
      mockOpen.mockResolvedValueOnce(last);
      await click(CONNECT);
      expect(alert()).toHaveTextContent(DEVICE_ERROR_TEXT.failed);
      await pass(LIFETIME);
      expect(alert()).toHaveTextContent(DEVICE_ERROR_TEXT.failed);
      await plug(0, PROOF_WITH_BITBOX);
      expect(mockClient.ultraRegister.mock.calls[1][2]).toMatchObject({ challengeId: 'c2' });
    });

    it('is followed no longer once the view was left', async () => {
      const { view } = await firstSigned();
      expect(waitingTimers()).toBe(1);
      view.unmount();
      expect(waitingTimers()).toBe(0);
    });
  });

  describe('confirmed on another device of the account meanwhile', () => {
    async function unconfirmed(): Promise<ReturnType<typeof open>> {
      const page = open('three-devices');
      await readAll();
      await click(REGISTER_BITBOX);
      await plug(0);
      const last = bitbox(1);
      last.signKeyProof.mockRejectedValueOnce(coded('hardware-device-error'));
      mockOpen.mockResolvedValueOnce(last);
      await click(CONNECT);
      return page;
    }

    it('goes on to the sheet with the answer that says so', async () => {
      const { show } = await unconfirmed();
      show(ownKeys([listed(THREE_DEVICES, { bound: false })]));
      expect(screen.getByTestId('multisig-setup-proof')).toBeInTheDocument();
      show(ownKeys([listed(THREE_DEVICES)]));
      expect(screen.getByRole('heading', { name: 'Your wallet sheet' })).toBeInTheDocument();
      expect(screen.queryByRole('note')).not.toBeInTheDocument();
      await click('Done');
      expect(screen.getByTestId('multisig-wallet')).toHaveAttribute('data-key-set', 'set-1');
    });

    it('says on the sheet no longer that it is not confirmed', async () => {
      const { show } = await unconfirmed();
      await click('Not now');
      expect(screen.getByRole('note')).toHaveTextContent(NOT_CONFIRMED);
      show(ownKeys([listed(THREE_DEVICES)]));
      expect(screen.queryByRole('note')).not.toBeInTheDocument();
    });
  });

  it('returns to the list after Done when the answer no longer has the wallet', async () => {
    open('three-devices');
    await readAll();
    await registerAll();
    expect(onLeave).not.toHaveBeenCalled();
    await click('Done');
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('stays after Done with a way to ask again when the account cannot be read', async () => {
    const { keys, show } = open('three-devices');
    await readAll();
    await registerAll();
    (keys.load as jest.Mock).mockRejectedValueOnce(coded('x'));
    await click('Done');
    show(ownKeys([], { failed: true }));
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('goes back to the page without storing anything', async () => {
    open('three-devices');
    await plug(0);
    await click('Back');
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(mockClient.ultraRegister).not.toHaveBeenCalled();
  });

  it('shows nothing of a step that was left', async () => {
    const { view, keys } = open('three-devices');
    await readAll();
    let resolve!: (answer: unknown) => void;
    mockClient.ultraRegister.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    await registerAll();
    view.unmount();
    await act(async () => resolve({ id: 'set-1' }));
    expect(mockClient.ultraChallenge).not.toHaveBeenCalled();
    // The account holds it all the same: the list is read again.
    expect(keys.load).toHaveBeenCalledTimes(1);
  });

  it('says no longer that the wallet is not confirmed when its proof counts after Not now', async () => {
    const { keys } = open('three-devices');
    await readAll();
    let resolve!: (answer: unknown) => void;
    mockClient.ultraRegister
      .mockResolvedValueOnce({ id: 'set-1' })
      .mockReturnValueOnce(new Promise((done) => (resolve = done)));
    await registerAll();
    await click('Not now');
    expect(screen.getByRole('note')).toHaveTextContent(NOT_CONFIRMED);
    await act(async () => resolve({ id: 'set-1' }));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(keys.load).toHaveBeenCalledTimes(2);
  });

  it('says that the first signature stays when the second BitBox02 declines the proof', async () => {
    mockClient.ultraRegister
      .mockRejectedValueOnce(coded('DescriptorRegisteredElsewhere', { statusCode: 409 }))
      .mockRejectedValueOnce(coded('SecondProofRequired', { statusCode: 409 }));
    open('three-devices');
    await readAll();
    await registerAll();
    const second = bitbox(0);
    second.signKeyProof.mockRejectedValueOnce(coded('hardware-cancelled', { device: 'bitbox02' }));
    mockOpen.mockResolvedValueOnce(second);
    await click(PROOF_WITH_BITBOX);
    expect(alert()).toHaveTextContent(SECOND_DECLINED);
    expect(alert()).not.toHaveTextContent('Nothing was signed');
  });

  it('says why this browser reaches no BitBox02 in place of the button', () => {
    mockSupport = { supported: false, reason: 'firefox' };
    open('three-devices');
    expect(screen.getByText(UNSUPPORTED_TEXT.firefox)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CONNECT })).not.toBeInTheDocument();
  });
});

describe('a new wallet of two BitBox02 and the open wallet', () => {
  it('reads two devices, adds the key of the wallet and confirms with it', async () => {
    open('two-devices-and-wallet', openSession(walletRing()));
    expect(screen.getByRole('heading', { name: 'Two BitBox02 and this wallet' })).toHaveFocus();
    expect(screen.getByText('Key of this DFX Web Wallet')).toBeInTheDocument();
    await plug(0);
    expect(screen.getByText('1 of 2 BitBox02 read')).toBeInTheDocument();
    await plug(1);
    expect(screen.getByRole('heading', { name: `Multisig wallet ${WITH_WALLET.checksum}` })).toBeInTheDocument();
    expect(screen.getByText(CHECK_WALLET_KEY.replace('{{path}}', "m/48'/0'/0'/2'"))).toBeInTheDocument();
    await click(REGISTER_BITBOX);
    const last = await plug(0);

    expect(last.signKeyProof).not.toHaveBeenCalled();
    expect(mockClient.ultraRegister.mock.calls[0][1]).toBe(WITH_WALLET.descriptor);
    expect(mockClient.ultraRegister.mock.calls[1][2]).toEqual({
      challengeId: 'c1',
      proofs: [{ fingerprint: WALLET_KEY.fingerprint, signature: expect.stringMatching(/^[A-Za-z0-9+/]{87}=$/) }],
    });
    expect(screen.getByRole('heading', { name: 'Your wallet sheet' })).toBeInTheDocument();
  });

  it('refuses a BitBox02 with the recovery words of the open wallet, and takes another one in its place', async () => {
    open('two-devices-and-wallet', openSession(walletRing()));
    await plug(0);
    const same = bitbox(1);
    same.key.mockReturnValue(WALLET_KEY);
    mockOpen.mockResolvedValueOnce(same);
    await click(CONNECT);
    expect(alert()).toHaveTextContent(PASSKEY_ERROR_KEYS_OF_ONE_DEVICE);
    expect(mockClose).toHaveBeenLastCalledWith(same);
    expect(screen.getByText('1 of 2 BitBox02 read')).toBeInTheDocument();
    await plug(1);
    expect(screen.getByRole('heading', { name: `Multisig wallet ${WITH_WALLET.checksum}` })).toBeInTheDocument();
  });

  it('refuses it as the first BitBox02 too, so the setup can still be completed', async () => {
    open('two-devices-and-wallet', openSession(walletRing()));
    const same = bitbox(0);
    same.key.mockReturnValue(WALLET_KEY);
    mockOpen.mockResolvedValueOnce(same);
    await click(CONNECT);
    expect(alert()).toHaveTextContent(PASSKEY_ERROR_KEYS_OF_ONE_DEVICE);
    expect(mockClose).toHaveBeenLastCalledWith(same);
    expect(screen.getByText('0 of 2 BitBox02 read')).toBeInTheDocument();
    await plug(0);
    await plug(1);
    expect(screen.getByRole('heading', { name: `Multisig wallet ${WITH_WALLET.checksum}` })).toBeInTheDocument();
  });

  // It holds the key of the open wallet, so it is a key of the wallet: counted, the wallet would be finished while one of
  // the two BitBox02 never took it.
  it.each([
    ['before both BitBox02', 0],
    ['in place of the second one', 1],
  ])('counts no BitBox02 with its recovery words when the devices take the wallet, %s', async (_name, count) => {
    open('two-devices-and-wallet', openSession(walletRing()));
    await plug(0);
    const second = await plug(1);
    if (count) await click(REGISTER_BITBOX);
    else act(() => mockOpen.mock.calls[1][0].onClose());
    expect(second.register).toHaveBeenCalledTimes(count);
    const same = bitbox(0);
    same.multisigKey.mockResolvedValue(WALLET_KEY);
    mockOpen.mockResolvedValueOnce(same);
    await click(CONNECT);
    expect(alert()).toHaveTextContent(PASSKEY_ERROR_KEYS_OF_ONE_DEVICE);
    expect(same.register).not.toHaveBeenCalled();
    expect(mockClose).toHaveBeenLastCalledWith(same);
    expect(screen.queryAllByText(/Added/)).toHaveLength(count);
    expect(mockClient.ultraRegister).not.toHaveBeenCalled();
    if (!count) await plug(1);
    await plug(0);
    expect(mockClient.ultraRegister).toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Your wallet sheet' })).toBeInTheDocument();
  });

  it('asks a BitBox02 for the second proof once the wallet gave the first', async () => {
    mockClient.ultraRegister
      .mockRejectedValueOnce(coded('DescriptorRegisteredElsewhere', { statusCode: 409 }))
      .mockRejectedValueOnce(coded('SecondProofRequired', { statusCode: 409 }));
    open('two-devices-and-wallet', openSession(walletRing()));
    await plug(0);
    await plug(1);
    await click(REGISTER_BITBOX);
    await plug(0);
    expect(screen.queryByRole('button', { name: PROOF_WITH_WALLET })).not.toBeInTheDocument();
    await click(PROOF_WITH_BITBOX);
    expect(mockClient.ultraRegister.mock.calls[2][2].proofs).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Your wallet sheet' })).toBeInTheDocument();
  });
});

describe('an existing wallet', () => {
  const paste = async (text: string) => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: async () => text, writeText: jest.fn(async () => undefined) },
    });
    await click('Paste');
  };

  it('takes a descriptor as another coordinator writes it, and shows its keys before it is stored', async () => {
    const { keys } = open('existing', openSession(walletRing()));
    expect(screen.getByRole('heading', { name: 'Add an existing multisig wallet' })).toHaveFocus();
    await paste('wsh(multi(2,xpub))');
    expect(screen.getByText(PASSKEY_ERROR_MULTISIG_ONLY)).toBeInTheDocument();
    await paste(WITH_WALLET.descriptor.replace(/(\d)h(?=[/\]])/g, "$1'").replace(/#.*$/, ''));
    expect(screen.getByRole('heading', { name: `Multisig wallet ${WITH_WALLET.checksum}` })).toHaveFocus();
    expect(screen.getByText('Any two of these three keys send from this wallet.')).toBeInTheDocument();
    await click('Enter another descriptor');
    await paste(WITH_WALLET.descriptor);
    await click('Add wallet');
    // Stored first, then bound with the key of the open wallet at once.
    expect(mockClient.ultraRegister).toHaveBeenCalledTimes(2);
    expect(mockClient.ultraRegister.mock.calls[0][1]).toBe(WITH_WALLET.descriptor);
    expect(keys.load).toHaveBeenCalled();
    expect(screen.getByText('Loading…')).toBeInTheDocument();
  });

  it('offers the key of the open wallet for another coordinator, and none without it', async () => {
    const { view } = open('existing', openSession(walletRing()));
    await paste('');
    const section = within(screen.getByRole('region', { name: 'Key of this DFX Web Wallet' }));
    expect(section.getByTestId('multisig-text')).toHaveTextContent(originKey(WALLET_KEY));
    await act(async () => {
      fireEvent.click(section.getByRole('button', { name: 'Copy' }));
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(originKey(WALLET_KEY));
    expect(section.getByRole('status')).toHaveTextContent('Key copied');
    view.unmount();
    open('existing');
    expect(screen.queryByRole('region', { name: 'Key of this DFX Web Wallet' })).not.toBeInTheDocument();
  });

  it('opens a wallet this account has confirmed already without another request', async () => {
    open('existing', openSession(), ownKeys([listed(THREE_DEVICES)]));
    await paste(THREE_DEVICES.descriptor);
    await click('Add wallet');
    expect(mockClient.ultraRegister).not.toHaveBeenCalled();
    expect(screen.getByTestId('multisig-wallet')).toBeInTheDocument();
  });

  it('reads the list again for a wallet that was stored after the page was left', async () => {
    const { view, keys } = open('existing');
    await paste(THREE_DEVICES.descriptor);
    let resolve!: (answer: unknown) => void;
    mockClient.ultraRegister.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    await click('Add wallet');
    view.unmount();
    await act(async () => resolve({ id: 'set-1' }));
    expect(keys.load).toHaveBeenCalledTimes(1);
  });

  it('leaves it unconfirmed on Not now and opens it', async () => {
    const { show } = open('existing');
    await paste(THREE_DEVICES.descriptor);
    await click('Add wallet');
    // No key of it is at hand: the proof waits for the visitor.
    expect(mockClient.ultraChallenge).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: PROOF_WITH_BITBOX })).toBeInTheDocument();
    await click('Not now');
    show(ownKeys([listed(THREE_DEVICES, { bound: false })]));
    expect(screen.getByTestId('multisig-proof')).toBeInTheDocument();
  });

  it('opens at the proof once another device of the account has confirmed it', async () => {
    const { show } = open('existing');
    await paste(THREE_DEVICES.descriptor);
    await click('Add wallet');
    show(ownKeys([listed(THREE_DEVICES, { bound: false })]));
    expect(screen.getByTestId('multisig-add-proof')).toBeInTheDocument();
    show(ownKeys([listed(THREE_DEVICES)]));
    await act(async () => undefined);
    expect(screen.getByTestId('multisig-wallet')).toHaveAttribute('data-key-set', 'set-1');
    expect(screen.queryByTestId('multisig-proof')).not.toBeInTheDocument();
  });

  it('says why wallet-api did not take it, and brings one of another account here only with the proof', async () => {
    mockClient.ultraRegister
      .mockRejectedValueOnce(coded('DescriptorInvalid', { statusCode: 400 }))
      .mockRejectedValueOnce(coded('DescriptorRegisteredElsewhere', { statusCode: 409 }));
    const { keys } = open('existing');
    await paste(THREE_DEVICES.descriptor);
    await click('Add wallet');
    expect(alert()).toHaveTextContent(PASSKEY_ERROR_MULTISIG_ONLY);
    await click('Add wallet');
    expect(screen.getByTestId('multisig-add-proof')).toBeInTheDocument();
    // The BitBox02 of a wallet that comes from another account may not know it yet.
    expect(screen.getByTestId('multisig-compare-keys')).toHaveTextContent(COMPARE_BEFORE_ADDING);
    expect(keys.load).not.toHaveBeenCalled();
    await click('Not now');
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});
