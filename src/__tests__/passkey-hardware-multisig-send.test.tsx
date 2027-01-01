// The send of a 2-of-3 wallet of own keys: which keys are asked in turn, what the page says between two signatures, and
// how a payment ends. The send panel, the device and the package's MultisigSend are replaced; the stand-in of the send
// asks one signer after the other and ends as the package does (its own tests cover the PSBTs).
const mockOpen = jest.fn();
const mockClose = jest.fn(async (..._args: unknown[]) => undefined);
const mockClient = { multisigSend: jest.fn(), ultraDiscard: jest.fn(), walletSettings: jest.fn() };
const mockApi = { getBitcoinFees: jest.fn(), getBtcValue: jest.fn(), checkDestination: jest.fn() };
const mockWalletSigner = jest.fn();
let mockDestinationCheck = false;
let mockPanel: Record<string, unknown> = {};

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-GB',
    translate: (_namespace: string, text: string, values: Record<string, string> = {}) =>
      text.replace(/{{(\w+)}}/g, (_match, name: string) => values[name]),
  }),
}));
jest.mock('../contexts/layout.context', () => ({ useLayoutContext: () => undefined }));
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: () => mockApi }));
jest.mock('@dfx.swiss/wallet', () => ({
  ...jest.requireActual('@dfx.swiss/wallet'),
  KeyRingMultisigSigner: function KeyRingMultisigSigner(ring: unknown) {
    return mockWalletSigner(ring);
  },
}));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  useWalletFeature: (name: string) => name === 'destinationCheck' && mockDestinationCheck,
}));
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-transfer'),
  PasskeySendPanel: (props: Record<string, unknown>) => {
    const { useSendPageStep } = jest.requireActual('../components/home/wallet/passkey-wallet-page');
    mockPanel = { ...props, step: useSendPageStep() };
    return (
      <>
        {props.reviewStatus as never}
        {props.reviewDetails as never}
      </>
    );
  },
}));
jest.mock('../hardware/multisig-transport', () => ({
  ...jest.requireActual('../hardware/multisig-transport'),
  openMultisigTransport: (...args: unknown[]) => mockOpen(...args),
  closeMultisigTransport: (...args: unknown[]) => mockClose(...args),
}));
jest.mock('../components/home/wallet/wallet-client', () => ({ createWalletClient: () => mockClient }));

import { act, render, screen } from '@testing-library/react';
import {
  PASSKEY_ERROR_DEVICE_SIGNED,
  PASSKEY_ERROR_NOT_IN_WALLET,
  PASSKEY_ERROR_PAYMENT_OPEN,
  PASSKEY_ERROR_PAYMENT_PREPARED,
} from '../components/home/wallet/passkey-error-text';
import PasskeyHardwareMultisigSend, {
  CONNECT_NEXT_TO_SIGN,
  CONNECT_TO_SIGN,
  SIGN_WITH_TWO,
  SIGN_WITH_WALLET,
  CONFIRM_AGAIN,
  CONFIRM_ON_BITBOX,
  KEY_SET_WITHDRAWN,
} from '../components/home/wallet/passkey-hardware-multisig-send';
import { getLiveVersion, LOST_LIVE_EVENT, publishLiveVersion } from '../components/home/wallet/passkey-live';
import { getEndedPayment, setEndedPayment } from '../components/home/wallet/passkey-lock';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { paymentErrorText } from '../components/home/wallet/passkey-transfer';
import { SendPageStepContext, type SendPageStep } from '../components/home/wallet/passkey-wallet-page';
import { FeatureFlags } from '../config/feature-flags';
import { DEVICE_ERROR_TEXT } from '../hardware/device-transport';
import {
  DEVICE_KEYS,
  THREE_DEVICES,
  WALLET_KEY,
  WITH_WALLET,
  accountView,
  bitbox,
  coded,
  listed,
  walletRing,
} from '../test-utils/multisig';
import { click, openSession, waitingTimers } from '../test-utils/multisig-view';
import { type KeySet, readKeySet, SECOND_DECLINED } from '../components/home/wallet/passkey-hardware-multisig-api';
import { useMultisigDevice } from '../components/home/wallet/passkey-hardware-multisig-device';
import { COMPARE_BEFORE_ADDING } from '../components/home/wallet/passkey-hardware-multisig-parts';

const CONNECT = 'Connect BitBox02';
const INPUT = { destination: 'bc1qto', amount: '15000', feeRate: 'normal' };
const SENT = { txid: 'a'.repeat(64) };
const OTHER_TXID = 'c'.repeat(64);
const SIGNED = { psbt: 'signed' };
const ENDED = 'This payment can no longer be signed. Nothing was sent. Please start it again.';

type Failure = Error & { code?: string };
interface Progress {
  signatures: number;
  signedBy: string[];
  failure?: unknown;
}

// What the stand-in of the package's send does: each payment has its id, and ends as MultisigSend ends it.
let payments = 0;
let sends: ReturnType<typeof standIn>[] = [];
let submit: () => Promise<unknown>;
// The passkey confirmation before the first key, and what puts the two signatures together before the submit.
let gate: () => Promise<unknown>;
let combine: () => Promise<unknown>;
const never = () => new Promise<never>(() => undefined);
let lifetime = 60 * 60 * 1000;

function standIn(session: OpenPasskey) {
  const preparedId = `prep-${++payments}`;
  let stop!: (error: unknown) => void;
  const stopped = new Promise<never>((_, reject) => (stop = reject));
  stopped.catch(() => undefined);
  let over = false;
  const during = <T,>(step: () => T | Promise<T>): Promise<T> => Promise.race([Promise.resolve().then(step), stopped]);
  const prepared = {
    prepare: {
      preparedId,
      txid: SENT.txid,
      expiresAt: new Date(Date.now() + lifetime).toISOString(),
      destination: 'bc1qto',
      amount: 15000,
      change: 84550,
    },
    summary: { fee: 450n },
    vsize: { min: 180, max: 181 },
  };
  const end = (code: string) => {
    over = true;
    stop(coded(code));
  };
  const sender = {
    send: jest.fn(async (_params: unknown, confirm: (shown: unknown) => Promise<boolean>, signers: unknown) => {
      if (over) throw coded('sign-check-refused');
      if (!(await during(() => confirm(prepared)))) throw coded('send-cancelled');
      await during(gate);
      const signedBy: string[] = [];
      let failure: { failure?: unknown } = {};
      while (signedBy.length < 2) {
        const progress = { signatures: signedBy.length, signedBy: [...signedBy], ...failure };
        failure = {};
        const signer = await during(() => (signers as (now: Progress) => Promise<ReturnType<typeof bitbox>>)(progress));
        try {
          const key = await during(() => signer.multisigKey(WITH_OR_THREE, () => undefined));
          await during(() => signer.register?.(WITH_OR_THREE, () => undefined));
          await during(() => signer.signPsbt('psbt', {} as never));
          signedBy.push((key as { fingerprint: string }).fingerprint);
        } catch (error) {
          if (over || signedBy.length === 0) throw error;
          failure = { failure: error };
        }
      }
      await during(combine);
      // Once submitted nothing ends the wait for the answer.
      return submit();
    }),
    confirmAndSubmit: jest.fn(async () => SENT),
    submit: jest.fn(async () => SENT),
    cancel: jest.fn(async () => end('send-cancelled')),
  };
  const abort = new AbortController();
  let closed = false;
  const send = {
    sender,
    prepared,
    during,
    ended: abort.signal,
    get closed() {
      return closed;
    },
    get open() {
      return !closed && getOpenPasskey()?.token === session.token;
    },
    end: jest.fn(() => {
      abort.abort();
      end('sign-check-refused');
    }),
    release: jest.fn(),
    // The lock, or the lost internet.
    close: () => {
      closed = true;
      send.end();
    },
    session,
  };
  return send;
}

let WITH_OR_THREE = THREE_DEVICES;
const load = jest.fn();
const onHeld = jest.fn();
const onEnded = jest.fn();
const onDone = jest.fn();

// The page around the send view, and the panel's own Back in it.
const outer = { report: jest.fn(), setBack: jest.fn() };
const panelBack = jest.fn();
let paged = true;

interface Standing {
  listed?: boolean;
  offered?: boolean;
}

function Harness({
  session,
  wallet,
  listed: isListed = true,
  offered = true,
}: Standing & { session: OpenPasskey; wallet: KeySet }) {
  const device = useMultisigDevice('scope');
  return (
    <SendPageStepContext.Provider value={paged ? (outer as unknown as SendPageStep) : undefined}>
      <PasskeyHardwareMultisigSend
        session={session}
        wallet={wallet}
        keySet={readKeySet(wallet.descriptor, 'mainnet') as typeof THREE_DEVICES}
        walletKey={session.keys && WALLET_KEY}
        device={device}
        unsupported={undefined}
        listed={isListed}
        offered={offered}
        load={load}
        onHeld={onHeld}
        onEnded={onEnded}
        onDone={onDone}
      />
    </SendPageStepContext.Provider>
  );
}

async function open(set: typeof THREE_DEVICES, patch: Partial<KeySet> = {}) {
  WITH_OR_THREE = set;
  const session = openSession(set === WITH_WALLET ? walletRing() : undefined);
  setOpenPasskey(session);
  const wallet = listed(set, patch);
  load.mockResolvedValue(accountView([wallet]));
  const view = render(<Harness session={session} wallet={wallet} />);
  await act(async () => undefined);
  // The wallet as a later answer of wallet-api lists it.
  const answer = (next: Partial<KeySet>, standing: Standing = {}) =>
    view.rerender(<Harness session={session} wallet={{ ...wallet, ...next }} {...standing} />);
  return { view, wallet, answer };
}

const step = () => mockPanel.step as SendPageStep;

// Back of the page header while the panel shows a step with its own way back.
function pageBack(): void {
  step().setBack(panelBack);
  (outer.setBack.mock.calls[outer.setBack.mock.calls.length - 1][0] as () => void)();
}

// Starts a payment as the panel does. `answer` is the visitor's decision in its review, which can stay open.
async function pay(answer: boolean | 'open' = true) {
  let decide!: (yes: boolean) => void;
  const confirm = jest.fn((_review: unknown) => {
    return answer === 'open' ? new Promise<boolean>((resolve) => (decide = resolve)) : Promise.resolve(answer);
  });
  let outcome!: Promise<unknown>;
  await act(async () => {
    outcome = (mockPanel.send as (input: unknown, confirm: unknown) => Promise<unknown>)(INPUT, confirm).catch(
      (error) => error,
    );
  });
  const done = async () => {
    let result: unknown;
    await act(async () => {
      result = await outcome;
    });
    return result;
  };
  return { confirm, done, decide: (yes: boolean) => act(async () => decide(yes)) };
}

async function plug(position: number) {
  const device = bitbox(position);
  mockOpen.mockResolvedValueOnce(device);
  await click(CONNECT);
  return device;
}

const signatures = () => screen.getByTestId('multisig-send-signing');
const lastSend = () => sends[sends.length - 1];
const flags = { ...FeatureFlags };

beforeEach(() => {
  jest.clearAllMocks();
  mockOpen.mockReset();
  load.mockReset();
  payments = 0;
  sends = [];
  lifetime = 60 * 60 * 1000;
  submit = async () => SENT;
  gate = async () => undefined;
  combine = async () => undefined;
  paged = true;
  mockDestinationCheck = false;
  mockClient.multisigSend.mockImplementation((session: OpenPasskey) => {
    const send = standIn(session);
    sends.push(send);
    return send;
  });
  mockClient.ultraDiscard.mockReset().mockResolvedValue(undefined);
  mockClient.walletSettings.mockReset().mockResolvedValue({ currency: 'EUR' });
  mockWalletSigner.mockReset().mockImplementation(() => ({
    multisigKey: async () => WALLET_KEY,
    signPsbt: async (psbt: string) => psbt,
  }));
  setEndedPayment(undefined);
});
afterEach(() => {
  jest.useRealTimers();
  setOpenPasskey(undefined);
  Object.assign(FeatureFlags, flags);
});

describe('a payment signed by two BitBox02', () => {
  it('is prepared from the fresh account view, confirmed once and signed by one device after the other', async () => {
    // An older wallet-api lists no prepared payments.
    const { wallet } = await open(THREE_DEVICES, { prepared: undefined });
    const { confirm, done } = await pay();
    expect(lastSend().sender.send.mock.calls[0][0]).toMatchObject({ wallet, destination: 'bc1qto', amount: 15000n });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ amount: '15000', fee: '450', change: '84550' }));
    expect(signatures()).toHaveTextContent('0 of 2 signatures');
    expect(signatures()).toHaveTextContent(CONNECT_TO_SIGN);
    expect(onHeld).toHaveBeenLastCalledWith(true);

    const first = await plug(0);
    expect(first.register).toHaveBeenCalledTimes(1);
    expect(first.signPsbt).toHaveBeenCalledTimes(1);
    expect(mockClose).toHaveBeenLastCalledWith(first);
    expect(signatures()).toHaveTextContent('1 of 2 signatures');
    expect(signatures()).toHaveTextContent(CONNECT_NEXT_TO_SIGN);
    await plug(2);
    expect(await done()).toBe(SENT);
    expect(screen.queryByTestId('multisig-send-signing')).not.toBeInTheDocument();
    // The account is read before the payment and after it.
    expect(load).toHaveBeenCalledTimes(2);
    // The outcome stays on the page until the visitor leaves it.
    expect(onHeld).toHaveBeenLastCalledWith(true);
    act(() => step().report(null));
    act(() => step().report('Check the payment', { inset: true }));
    expect(onHeld).toHaveBeenLastCalledWith(true);
    act(() => step().report('Send', { inset: true }));
    expect(onHeld).toHaveBeenLastCalledWith(false);
    expect(outer.report).toHaveBeenLastCalledWith('Send', { inset: true });
  });

  it('shows fee rate, change, time and signatures with the review, and no other signer to choose', async () => {
    await open(THREE_DEVICES);
    await pay('open');
    const details = screen.getByTestId('multisig-send-details');
    expect(details).toHaveTextContent('2.5 sat/vB');
    expect(details).toHaveTextContent('84550 sats');
    expect(details).toHaveTextContent('0 of 2 signatures');
    expect(details).toHaveTextContent('This wallet locks after 15 minutes without input');
    expect(screen.queryByRole('button', { name: SIGN_WITH_TWO })).not.toBeInTheDocument();
    expect(mockPanel).toMatchObject({ availableOnly: true, form: true });
    expect(screen.queryByTestId('multisig-send-signing')).not.toBeInTheDocument();
    expect(onHeld).not.toHaveBeenCalledWith(true);
  });

  it('asks a device that has signed, or that is no key of the wallet, for nothing', async () => {
    await open(THREE_DEVICES);
    const { done } = await pay();
    const stranger = await plug(3);
    expect(signatures()).toHaveTextContent(PASSKEY_ERROR_NOT_IN_WALLET);
    expect(stranger.signPsbt).not.toHaveBeenCalled();
    await plug(0);
    const again = await plug(0);
    expect(signatures()).toHaveTextContent(PASSKEY_ERROR_DEVICE_SIGNED);
    expect(again.signPsbt).not.toHaveBeenCalled();
    expect(again.register).not.toHaveBeenCalled();
    await plug(1);
    expect(await done()).toBe(SENT);
  });

  it('says what the device asks while it signs', async () => {
    await open(THREE_DEVICES);
    await pay();
    const device = bitbox(0);
    let sign!: (psbt: string) => void;
    device.signPsbt.mockReturnValueOnce(new Promise((resolve) => (sign = resolve)));
    mockOpen.mockResolvedValueOnce(device);
    await click(CONNECT);
    expect(signatures()).toHaveTextContent(CONFIRM_ON_BITBOX);
    expect(screen.queryByRole('button', { name: CONNECT })).not.toBeInTheDocument();
    await act(async () => sign('psbt'));
    expect(signatures()).toHaveTextContent('1 of 2 signatures');
  });

  // MS-3: a BitBox02 that does not know the wallet takes it before it signs.
  it('says how to compare the keys before each device and while one is asked', async () => {
    await open(THREE_DEVICES);
    await pay();
    const compare = () => expect(screen.getByTestId('multisig-compare-keys')).toHaveTextContent(COMPARE_BEFORE_ADDING);
    compare();
    await plug(0);
    compare();
    const second = bitbox(1);
    second.register.mockReturnValueOnce(never());
    mockOpen.mockResolvedValueOnce(second);
    await click(CONNECT);
    expect(second.register).toHaveBeenCalledTimes(1);
    compare();
  });

  // Declined on the device: a stand-in, the published simulator cannot decline (docs/own-key-wallets.md, proof 6).
  it('ends with the refusal of the first device, and keeps the first signature when the second refuses', async () => {
    const declined = coded('hardware-cancelled', { device: 'bitbox02' });
    await open(THREE_DEVICES);
    const first = await pay();
    let device = bitbox(0);
    device.signPsbt.mockRejectedValueOnce(declined);
    mockOpen.mockResolvedValueOnce(device);
    await click(CONNECT);
    expect(paymentErrorText(await first.done())).toBe('You declined on the BitBox02. Nothing was signed or stored.');

    const second = await pay();
    await plug(0);
    device = bitbox(1);
    device.signPsbt.mockRejectedValueOnce(declined);
    mockOpen.mockResolvedValueOnce(device);
    await click(CONNECT);
    expect(signatures()).toHaveTextContent(SECOND_DECLINED);
    expect(signatures()).toHaveTextContent('1 of 2 signatures');
    await plug(2);
    expect(await second.done()).toBe(SENT);
  });

  // The device declines before it is asked to sign: also then the page never says that nothing was signed.
  it('says after the first signature that it stays, also when the next device names no key', async () => {
    await open(THREE_DEVICES);
    await pay();
    await plug(0);
    const device = bitbox(1);
    device.multisigKey.mockRejectedValueOnce(coded('hardware-cancelled', { device: 'bitbox02' }));
    mockOpen.mockResolvedValueOnce(device);
    await click(CONNECT);
    expect(signatures()).toHaveTextContent(SECOND_DECLINED);
    expect(signatures()).not.toHaveTextContent('Nothing was signed');
  });

  it('says why when the first BitBox02 is unplugged between two of its requests', async () => {
    await open(THREE_DEVICES);
    const { done } = await pay();
    const device = bitbox(0);
    device.register.mockImplementationOnce(async () => mockOpen.mock.calls[0][0].onClose());
    mockOpen.mockResolvedValueOnce(device);
    await click(CONNECT);
    expect(paymentErrorText(await done())).toBe(DEVICE_ERROR_TEXT.failed);
    expect(device.signPsbt).not.toHaveBeenCalled();
  });

  it('is not prepared for a wallet that is no longer in the account', async () => {
    await open(THREE_DEVICES);
    load.mockResolvedValueOnce(accountView([]));
    const { done } = await pay();
    expect(((await done()) as Failure).code).toBe('DescriptorNotRegistered');
    expect(sends).toHaveLength(0);
  });

  it('is not prepared when wallet-api offers own-key wallets no longer', async () => {
    const { wallet } = await open(THREE_DEVICES);
    load.mockResolvedValueOnce({ wallets: [wallet], unresolvedPayment: null });
    const { done } = await pay();
    expect(((await done()) as Failure).code).toBe('DescriptorNotRegistered');
    expect(sends).toHaveLength(0);
  });

  it('is not prepared for a wallet that is no longer confirmed for the account', async () => {
    const { wallet } = await open(THREE_DEVICES);
    load.mockResolvedValueOnce(accountView([{ ...wallet, bound: false }]));
    const { done } = await pay();
    expect(((await done()) as Failure).code).toBe('ProofRequired');
    expect(sends).toHaveLength(0);
  });
});

describe('a payment signed with the open wallet and one BitBox02', () => {
  it('is signed by the wallet at once after its confirmation, then by the device', async () => {
    await open(WITH_WALLET);
    const { done } = await pay();
    expect(mockWalletSigner).toHaveBeenCalledTimes(1);
    expect(signatures()).toHaveTextContent('1 of 2 signatures');
    expect(signatures()).toHaveTextContent(CONNECT_TO_SIGN);
    await plug(1);
    expect(await done()).toBe(SENT);
  });

  it('takes two BitBox02 instead when the visitor chooses so in the review', async () => {
    await open(WITH_WALLET);
    const { decide, done } = await pay('open');
    await click(SIGN_WITH_TWO);
    await click(SIGN_WITH_WALLET);
    await click(SIGN_WITH_TWO);
    await decide(true);
    expect(mockWalletSigner).not.toHaveBeenCalled();
    expect(signatures()).toHaveTextContent('0 of 2 signatures');
    await plug(0);
    expect(signatures()).toHaveTextContent(CONNECT_NEXT_TO_SIGN);
    await plug(1);
    expect(await done()).toBe(SENT);
  });

  it('offers no other choice once the payment is confirmed', async () => {
    await open(WITH_WALLET);
    const { decide } = await pay('open');
    expect(screen.getByRole('button', { name: SIGN_WITH_TWO })).toBeEnabled();
    await decide(true);
    expect(screen.queryByRole('button', { name: SIGN_WITH_TWO })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SIGN_WITH_WALLET })).not.toBeInTheDocument();
  });
});

describe('the confirmation of a payment that both keys signed', () => {
  const expired = () =>
    coded('confirmation-failed', {
      prepared: lastSend().prepared,
      signed: SIGNED,
      cause: coded('TransactionConfirmationInvalid'),
    });

  async function sign() {
    const run = await pay();
    await plug(0);
    await plug(1);
    return run;
  }

  it('is asked again when it expired, with the same signatures', async () => {
    submit = async () => Promise.reject(expired());
    await open(THREE_DEVICES);
    const { done } = await sign();
    expect(screen.getByTestId('multisig-send-again')).toBeInTheDocument();
    await click(CONFIRM_AGAIN);
    expect(await done()).toBe(SENT);
    expect(lastSend().sender.confirmAndSubmit).toHaveBeenCalledWith(lastSend().prepared, SIGNED);
  });

  it.each([
    ['Cancel', () => click('Cancel')],
    ['Back', () => act(async () => pageBack())],
  ])('ends the payment on %s', async (_name, leave) => {
    submit = async () => Promise.reject(expired());
    await open(THREE_DEVICES);
    const { done } = await sign();
    await leave();
    expect(((await done()) as Failure).code).toBe('send-cancelled');
    expect(lastSend().sender.cancel).toHaveBeenCalledWith('prep-1');
  });
});

describe('a signed payment whose time is over', () => {
  const unconfirmed = () =>
    coded('confirmation-failed', { prepared: lastSend().prepared, signed: SIGNED, cause: coded('x') });
  let refuse!: () => void;

  beforeEach(() => {
    jest.useFakeTimers();
    lifetime = 1000;
    submit = () => new Promise((_, reject) => (refuse = () => reject(unconfirmed())));
  });

  it.each([
    ['while its confirmation is asked again', true],
    ['before its confirmation failed', false],
  ])('is over %s: no confirmation can send it any more', async (_name, asked) => {
    await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    if (asked) await act(async () => refuse());
    expect(screen.queryByTestId('multisig-send-again') !== null).toBe(asked);
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    if (!asked) await act(async () => refuse());
    expect(((await done()) as Failure).code).toBe('prepare-expired');
    expect(screen.queryByTestId('multisig-send-again')).not.toBeInTheDocument();
  });
});

describe('a payment whose time ends while a step before its submit still waits', () => {
  const pass = (ms: number) =>
    act(async () => {
      jest.advanceTimersByTime(ms);
    });
  let go!: () => void;
  const held = () => new Promise<void>((resolve) => (go = resolve));

  beforeEach(() => {
    jest.useFakeTimers();
    lifetime = 1000;
  });

  it.each([
    ['the confirmation with the passkey', () => (gate = held), 0],
    ['what puts the two signatures together', () => (combine = held), 2],
  ])('is over at that moment while it waits for %s, and never submitted after it', async (_name, hold, signers) => {
    hold();
    const sent = jest.fn(async () => SENT);
    submit = sent;
    await open(THREE_DEVICES);
    const { done } = await pay();
    for (let position = 0; position < signers; position++) await plug(position);
    await pass(1000);
    expect(((await done()) as Failure).code).toBe('prepare-expired');
    expect(onHeld).toHaveBeenLastCalledWith(false);
    await act(async () => go());
    expect(mockOpen).toHaveBeenCalledTimes(signers);
    expect(sent).not.toHaveBeenCalled();
  });

  it('is over at that moment while its second confirmation runs', async () => {
    submit = () => lastSend().during(held);
    await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    await pass(1000);
    expect(((await done()) as Failure).code).toBe('prepare-expired');
  });

  it('keeps the outcome of a submit that had started', async () => {
    let sent!: (result: unknown) => void;
    submit = () => new Promise((resolve) => (sent = resolve));
    await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    await pass(1000);
    await act(async () => sent(SENT));
    expect(await done()).toBe(SENT);
    expect(onHeld).toHaveBeenLastCalledWith(true);
  });
});

// The page keeps this view for a payment; the newest answer of wallet-api says whether the wallet may still send.
describe('a payment of a wallet that may send no longer', () => {
  const withdraw = (answer: Awaited<ReturnType<typeof open>>['answer'], standing: Standing = {}) =>
    act(async () => answer({}, { offered: false, ...standing }));
  const silent = (position: number) => {
    const device = bitbox(position);
    device.signPsbt.mockReturnValueOnce(never());
    mockOpen.mockResolvedValueOnce(device);
    return click(CONNECT);
  };
  const unconfirmed = () =>
    coded('confirmation-failed', { prepared: lastSend().prepared, signed: SIGNED, cause: coded('x') });

  it.each<[string, () => void, () => Promise<unknown>, number]>([
    ['while the passkey is asked', () => (gate = never), async () => undefined, 0],
    ['before the first device', () => undefined, async () => undefined, 0],
    ['while the first device shows it', () => undefined, () => silent(0), 1],
    ['between the two signatures', () => undefined, () => plug(0), 1],
    ['while the second device shows it', () => undefined, () => plug(0).then(() => silent(1)), 2],
    ['while its signatures are put together', () => (combine = never), () => plug(0).then(() => plug(1)), 2],
    [
      'while its second confirmation runs',
      () => (submit = () => lastSend().during(never)),
      () => plug(0).then(() => plug(1)),
      2,
    ],
    [
      'while its confirmation is asked again',
      () => (submit = async () => Promise.reject(unconfirmed())),
      () => plug(0).then(() => plug(1)),
      2,
    ],
  ])('ends %s, with its device, and the page says so', async (_name, prepare, go, devices) => {
    prepare();
    const { answer } = await open(THREE_DEVICES);
    const { done } = await pay();
    await go();
    expect(onHeld).toHaveBeenLastCalledWith(true);
    await withdraw(answer);
    expect(((await done()) as Failure).code).toBe('sign-check-refused');
    expect(onEnded.mock.calls).toEqual([[KEY_SET_WITHDRAWN]]);
    expect(mockOpen).toHaveBeenCalledTimes(devices);
    expect(mockClose).toHaveBeenCalledTimes(devices);
    expect(screen.queryByTestId('multisig-send-signing')).not.toBeInTheDocument();
    expect(screen.queryByTestId('multisig-send-again')).not.toBeInTheDocument();
    expect(lastSend().sender.confirmAndSubmit).not.toHaveBeenCalled();
    expect(getEndedPayment()).toBeUndefined();
  });

  it('keeps a submit that has started, and its outcome', async () => {
    let sent!: (result: unknown) => void;
    submit = () => new Promise((resolve) => (sent = resolve));
    const { answer } = await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    await withdraw(answer);
    await act(async () => sent(SENT));
    expect(await done()).toBe(SENT);
    expect(onEnded).not.toHaveBeenCalled();
    expect(onHeld).toHaveBeenLastCalledWith(true);
  });

  it('may be submitted again when it may have been sent, but is not confirmed anew', async () => {
    const prepared = () => [{ preparedId: 'prep-1' } as never];
    let refusal: object = {};
    submit = async () =>
      Promise.reject(coded('submit-unknown', { prepared: lastSend().prepared, signed: SIGNED, ...refusal }));
    const { answer, wallet } = await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    const failure = await done();
    await withdraw(answer);
    expect(onEnded).not.toHaveBeenCalled();
    const retry = mockPanel.resubmit as (failure: unknown) => Promise<unknown>;
    await act(async () => void (await expect(retry(failure)).resolves.toBe(SENT)));

    refusal = { refusal: { code: 'TransactionConfirmationInvalid' } };
    const refused = coded('submit-unknown', { prepared: lastSend().prepared, signed: SIGNED, ...refusal });
    load.mockResolvedValue(accountView([{ ...wallet, prepared: prepared() }]));
    await act(async () => void (await expect(retry(refused)).rejects.toBe(refused)));
    expect(lastSend().sender.confirmAndSubmit).not.toHaveBeenCalled();
  });
});

describe('a payment that ends before both keys signed', () => {
  it.each([
    ['Back', () => act(async () => pageBack())],
    ['Cancel', () => click('Cancel')],
  ])('is released by %s, also with one signature', async (_name, leave) => {
    await open(THREE_DEVICES);
    // Before a payment is confirmed Back is the panel's own.
    act(() => pageBack());
    expect(panelBack).toHaveBeenCalledTimes(1);
    const { done } = await pay();
    await plug(0);
    await leave();
    expect(panelBack).toHaveBeenCalledTimes(1);
    expect(((await done()) as Failure).code).toBe('send-cancelled');
    expect(lastSend().sender.cancel).toHaveBeenCalledWith('prep-1');
    expect(screen.queryByTestId('multisig-send-signing')).not.toBeInTheDocument();
  });

  it('goes on when Back came too late for it', async () => {
    let sent!: (result: unknown) => void;
    submit = () => new Promise((resolve) => (sent = resolve));
    await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    lastSend().sender.cancel.mockRejectedValueOnce(coded('payment-submitting'));
    expect(signatures()).toHaveTextContent('2 of 2 signatures');
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    await act(async () => pageBack());
    await act(async () => sent(SENT));
    expect(await done()).toBe(SENT);
  });

  it('is over with its time while its review is open, and a late yes signs nothing', async () => {
    jest.useFakeTimers();
    lifetime = 1000;
    await open(WITH_WALLET);
    const { decide, done } = await pay('open');
    await act(async () => {
      jest.advanceTimersByTime(999);
    });
    expect(screen.getByTestId('multisig-send-details')).toHaveTextContent('Can be signed until');
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    const failure = (await done()) as Failure;
    expect(failure.code).toBe('prepare-expired');
    expect(paymentErrorText(failure)).toBe('This payment has expired. Nothing was sent. Please start it again.');
    expect(screen.queryByTestId('multisig-send-details')).not.toBeInTheDocument();
    await decide(true);
    expect(mockWalletSigner).not.toHaveBeenCalled();
    expect(onHeld).not.toHaveBeenCalledWith(true);
    // The account is read before the payment and once after its end.
    expect(load).toHaveBeenCalledTimes(2);
    expect(waitingTimers()).toBe(0);
  });

  it('is over with its time, while it waits for a device', async () => {
    jest.useFakeTimers();
    lifetime = 1000;
    await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(((await done()) as Failure).code).toBe('prepare-expired');
  });

  it('is not over at once where its time is longer than a timer can wait', async () => {
    jest.useFakeTimers();
    lifetime = 60 * 24 * 60 * 60 * 1000;
    await open(THREE_DEVICES);
    await pay();
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await plug(0);
    expect(screen.getByTestId('multisig-send-signing')).toHaveTextContent('1 of 2 signatures');
  });

  it('is over with its time, while a device shows it, and takes no signer after it', async () => {
    jest.useFakeTimers();
    lifetime = 1000;
    await open(THREE_DEVICES);
    const { done } = await pay();
    const device = bitbox(0);
    let sign!: (error: unknown) => void;
    device.signPsbt.mockReturnValueOnce(new Promise((_, reject) => (sign = reject)));
    mockOpen.mockResolvedValueOnce(device);
    await click(CONNECT);
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(mockClose).toHaveBeenCalledWith(device);
    await act(async () => sign(coded('hardware-device-error')));
    expect(((await done()) as Failure).code).toBe('prepare-expired');
  });

  it('is over with its time while the second device shows it, and asks for no other signer', async () => {
    jest.useFakeTimers();
    lifetime = 1000;
    await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    const second = bitbox(1);
    second.signPsbt.mockReturnValueOnce(new Promise(() => undefined));
    mockOpen.mockResolvedValueOnce(second);
    await click(CONNECT);
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(mockClose).toHaveBeenCalledWith(second);
    expect(((await done()) as Failure).code).toBe('prepare-expired');
  });

  it('takes no signer after its time when the first one signed at the last moment', async () => {
    jest.useFakeTimers();
    lifetime = 1000;
    await open(THREE_DEVICES);
    const { done } = await pay();
    const device = bitbox(0);
    let sign!: (psbt: string) => void;
    device.signPsbt.mockReturnValueOnce(new Promise((resolve) => (sign = resolve)));
    mockOpen.mockResolvedValueOnce(device);
    await click(CONNECT);
    // The device answered in the same moment: the send takes the signature and asks for the next signer.
    await act(async () => {
      sign('psbt');
      jest.advanceTimersByTime(1000);
    });
    expect(((await done()) as Failure).code).toBe('prepare-expired');
  });

  it('has nothing signed when the visitor declines it in the review', async () => {
    await open(THREE_DEVICES);
    const { done } = await pay(false);
    expect(((await done()) as Failure).code).toBe('send-cancelled');
    expect(onHeld).not.toHaveBeenCalledWith(true);
  });

  // The lock takes the page away: the login form says what became of the payment, and of that payment only.
  it.each([
    ['before a key signed', 0],
    ['between two signatures', 1],
  ])('is over with the lock %s, and the login says so', async (_name, count) => {
    const { view } = await open(THREE_DEVICES);
    const { done } = await pay();
    if (count) await plug(0);
    await act(async () => {
      setOpenPasskey(undefined);
      lastSend().close();
      view.unmount();
    });
    await done();
    expect(getEndedPayment()).toBe(ENDED);
    expect(onHeld).toHaveBeenLastCalledWith(false);
  });

  it('gives its view up when the internet ended it: the page says so, and the login nothing', async () => {
    await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    expect(onHeld).toHaveBeenLastCalledWith(true);
    await act(async () => lastSend().close());
    expect(paymentErrorText(await done())).toBe(ENDED);
    expect(onHeld).toHaveBeenLastCalledWith(false);
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(onEnded).toHaveBeenCalledWith(ENDED);
    expect(getEndedPayment()).toBeUndefined();
  });

  it('keeps its view with the outcome of a submit the lost internet left without an answer', async () => {
    submit = async () => {
      lastSend().close();
      throw coded('submit-unknown', { prepared: lastSend().prepared, signed: SIGNED });
    };
    await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    await done();
    expect(onHeld).toHaveBeenLastCalledWith(true);
    expect(onEnded).not.toHaveBeenCalled();
  });

  it('drops the sentence of an earlier payment when a new one starts', async () => {
    setEndedPayment(ENDED);
    await open(THREE_DEVICES);
    await pay('open');
    expect(getEndedPayment()).toBeUndefined();
  });
});

describe('what the next payment keeps of one that ended', () => {
  it.each([
    ['its connect', () => mockOpen.mockReturnValueOnce(new Promise(() => undefined))],
    [
      'the request for its key',
      () => {
        const silent = bitbox(0);
        silent.multisigKey.mockReturnValueOnce(new Promise(() => undefined));
        mockOpen.mockResolvedValueOnce(silent);
      },
    ],
  ])('is not a run that waits when %s was never answered: the next device connects', async (_name, prepare) => {
    await open(THREE_DEVICES);
    const first = await pay();
    prepare();
    await click(CONNECT);
    expect(screen.getByRole('button', { name: CONNECT })).toBeDisabled();
    await click('Cancel');
    expect(((await first.done()) as Failure).code).toBe('send-cancelled');

    const second = await pay();
    expect(screen.getByRole('button', { name: CONNECT })).toBeEnabled();
    await plug(0);
    await plug(1);
    expect(await second.done()).toBe(SENT);
  });

  it('is not its sentence', async () => {
    await open(THREE_DEVICES);
    const first = await pay();
    await plug(3);
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_NOT_IN_WALLET);
    await click('Cancel');
    await first.done();
    await pay();
    expect(signatures()).toHaveTextContent('0 of 2 signatures');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('is not its choice of signers: the wallet signs first again', async () => {
    await open(WITH_WALLET);
    const first = await pay('open');
    await click(SIGN_WITH_TWO);
    await first.decide(true);
    await click('Cancel');
    await first.done();
    expect(mockWalletSigner).not.toHaveBeenCalled();

    const second = await pay('open');
    expect(screen.getByRole('button', { name: SIGN_WITH_TWO })).toBeInTheDocument();
    await second.decide(true);
    expect(mockWalletSigner).toHaveBeenCalledTimes(1);
  });

  it('is not the question for its confirmation', async () => {
    submit = async () =>
      Promise.reject(
        coded('confirmation-failed', { prepared: lastSend().prepared, signed: SIGNED, cause: coded('x') }),
      );
    await open(THREE_DEVICES);
    await pay();
    await plug(0);
    await plug(1);
    expect(screen.getByTestId('multisig-send-again')).toBeInTheDocument();
    await pay('open');
    expect(screen.queryByTestId('multisig-send-again')).not.toBeInTheDocument();
  });
});

describe('one payment after the other', () => {
  it('releases the earlier one of this view first, and lets nothing of it reach the new one', async () => {
    const { wallet } = await open(THREE_DEVICES);
    const first = await pay();
    await plug(0);
    load.mockResolvedValueOnce(accountView([{ ...wallet, prepared: [{ preparedId: 'prep-1' } as never] }]));
    mockClient.ultraDiscard.mockRejectedValueOnce(coded('PrepareNotFound'));
    const second = await pay();
    expect(((await first.done()) as Failure).code).toBe('sign-check-refused');
    expect(sends[0].end).toHaveBeenCalled();
    expect(mockClient.ultraDiscard).toHaveBeenCalledWith(expect.anything(), 'prep-1');
    expect(signatures()).toHaveTextContent('0 of 2 signatures');
    await plug(0);
    await plug(1);
    expect(await second.done()).toBe(SENT);
  });

  it('is not prepared when wallet-api does not release the earlier one of this view', async () => {
    const { wallet } = await open(THREE_DEVICES);
    await pay();
    load.mockResolvedValueOnce(accountView([{ ...wallet, prepared: [{ preparedId: 'prep-1' } as never] }]));
    mockClient.ultraDiscard.mockRejectedValueOnce(coded('PreparePending'));
    const second = await pay();
    expect(((await second.done()) as Failure).code).toBe('PreparePending');
    expect(sends).toHaveLength(1);
  });

  it('counts no signature a device gives for the earlier one after the new one started', async () => {
    await open(THREE_DEVICES);
    await pay();
    const device = bitbox(0);
    let sign!: (psbt: string) => void;
    device.signPsbt.mockReturnValueOnce(new Promise((resolve) => (sign = resolve)));
    mockOpen.mockResolvedValueOnce(device);
    await click(CONNECT);
    await pay();
    await act(async () => sign('psbt'));
    expect(signatures()).toHaveTextContent('0 of 2 signatures');
  });

  it('counts no signature of the earlier one whose device was still closing when the new one started', async () => {
    await open(THREE_DEVICES);
    await pay();
    let closed!: (value: undefined) => void;
    mockClose.mockReturnValueOnce(new Promise((resolve) => (closed = resolve)));
    const device = await plug(0);
    expect(device.signPsbt).toHaveBeenCalledTimes(1);
    await pay();
    await act(async () => closed(undefined));
    expect(signatures()).toHaveTextContent('0 of 2 signatures');
    expect(signatures()).toHaveTextContent(CONNECT_TO_SIGN);
  });

  it('is not prepared while a payment another tab prepared holds the coins', async () => {
    await open(THREE_DEVICES, { prepared: [{ preparedId: 'other' } as never] });
    const { done } = await pay();
    expect(paymentErrorText(await done())).toBe(PASSKEY_ERROR_PAYMENT_PREPARED);
    expect(mockClient.ultraDiscard).not.toHaveBeenCalled();
    expect(sends).toHaveLength(0);
  });

  it.each(['rejected', 'failed'])(
    'is not prepared while the account lists a payment of the wallet as %s, which can still confirm',
    async (status) => {
      const { wallet } = await open(THREE_DEVICES);
      load.mockResolvedValueOnce(accountView([{ ...wallet, outgoing: [{ txid: OTHER_TXID, status } as never] }]));
      const { done } = await pay();
      expect(paymentErrorText(await done())).toBe(PASSKEY_ERROR_PAYMENT_OPEN);
      expect(mockClient.ultraDiscard).not.toHaveBeenCalled();
      expect(sends).toHaveLength(0);
    },
  );

  it('is prepared beside a payment that was replaced: the chain holds what replaced it', async () => {
    const { wallet } = await open(THREE_DEVICES);
    load.mockResolvedValueOnce(
      accountView([{ ...wallet, outgoing: [{ txid: OTHER_TXID, status: 'replaced' } as never] }]),
    );
    await pay();
    expect(sends).toHaveLength(1);
    expect(screen.queryByTestId('multisig-send-open')).not.toBeInTheDocument();
  });

  it('shows a payment the network refused and no form, until the account lists it as sent', async () => {
    const { answer } = await open(THREE_DEVICES, { outgoing: [{ txid: OTHER_TXID, status: 'rejected' } as never] });
    const shown = screen.getByTestId('multisig-send-open');
    expect(shown).toHaveTextContent(PASSKEY_ERROR_PAYMENT_OPEN);
    expect(shown).toHaveTextContent('Payment sent, outcome open');
    expect(shown).toHaveTextContent(OTHER_TXID);
    await click('Back');
    expect(onDone).toHaveBeenCalledTimes(1);
    answer({ outgoing: [{ txid: OTHER_TXID, status: 'broadcast' } as never] });
    expect(screen.queryByTestId('multisig-send-open')).not.toBeInTheDocument();
  });

  it('keeps the outcome of its own payment when the network refuses it, and starts no second one', async () => {
    const { wallet, answer } = await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    expect(await done()).toBe(SENT);
    const refused = { outgoing: [{ ...SENT, status: 'rejected' } as never] };
    answer(refused);
    expect(screen.queryByTestId('multisig-send-open')).not.toBeInTheDocument();
    expect(mockPanel.sentStatus).toBe('Outcome open');
    load.mockResolvedValueOnce(accountView([{ ...wallet, ...refused }]));
    const next = await pay();
    expect(paymentErrorText(await next.done())).toBe(PASSKEY_ERROR_PAYMENT_OPEN);
    expect(sends).toHaveLength(1);
    expect(screen.getByTestId('multisig-send-open')).toHaveTextContent(SENT.txid);
  });

  it('never releases one that may have been sent', async () => {
    submit = async () => Promise.reject(coded('submit-unknown', { prepared: lastSend().prepared, signed: SIGNED }));
    const { wallet } = await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    expect(((await done()) as Failure).code).toBe('submit-unknown');
    load.mockResolvedValueOnce(accountView([{ ...wallet, prepared: [{ preparedId: 'prep-1' } as never] }]));
    const next = await pay();
    expect(paymentErrorText(await next.done())).toBe(PASSKEY_ERROR_PAYMENT_PREPARED);
    expect(mockClient.ultraDiscard).not.toHaveBeenCalled();
  });

  it('is given up while the account is read for it', async () => {
    const { view, wallet } = await open(THREE_DEVICES);
    let answer!: (account: unknown) => void;
    load.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { done } = await pay();
    view.unmount();
    await act(async () => answer(accountView([wallet])));
    expect(((await done()) as Failure).code).toBe('sign-check-refused');
    expect(sends).toHaveLength(0);
  });

  it('shows no review of one whose view was left while it was prepared', async () => {
    const { view } = await open(THREE_DEVICES);
    let go!: () => void;
    mockClient.multisigSend.mockImplementationOnce((session: OpenPasskey) => {
      const send = standIn(session);
      const run = send.sender.send.getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
      send.sender.send.mockImplementationOnce(async (params, confirm, signers) => {
        await new Promise<void>((resolve) => (go = resolve));
        // The answer to the prepare overtook the end.
        if (!(await confirm(send.prepared))) throw coded('send-cancelled');
        return run(params, confirm, signers);
      });
      return send;
    });
    const { confirm, done } = await pay();
    view.unmount();
    await act(async () => go());
    expect(((await done()) as Failure).code).toBe('send-cancelled');
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each([
    ['before', false],
    ['as', true],
  ])('asks no device for one that ended %s the device named its key', async (_name, together) => {
    await open(THREE_DEVICES);
    const { done } = await pay();
    const device = bitbox(0);
    let member!: (key: unknown) => void;
    device.multisigKey.mockReturnValueOnce(new Promise((resolve) => (member = resolve as never)));
    mockOpen.mockResolvedValueOnce(device);
    await click(CONNECT);
    await act(async () => {
      pageBack();
      if (together) member(DEVICE_KEYS[0]);
    });
    await act(async () => member(DEVICE_KEYS[0]));
    expect(((await done()) as Failure).code).toBe('send-cancelled');
    expect(device.signPsbt).not.toHaveBeenCalled();
  });
});

describe('Try again of a payment whose submit failed', () => {
  it('submits the same signed payment on the same send and reads the account again', async () => {
    submit = async () => Promise.reject(coded('submit-unknown', { prepared: lastSend().prepared, signed: SIGNED }));
    await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    const failure = await done();
    load.mockClear();
    load.mockRejectedValue(coded('x'));
    await act(async () => {
      await expect((mockPanel.resubmit as (failure: unknown) => Promise<unknown>)(failure)).resolves.toBe(SENT);
    });
    expect(lastSend().sender.submit).toHaveBeenCalledWith(
      lastSend().prepared,
      SIGNED,
      expect.objectContaining({ outcomeUnknown: true }),
    );
    expect(load).toHaveBeenCalledTimes(1);
  });

  // Hard rule on events: the outcome follows the account view, also when another way than Try again settled it.
  it('is settled once the account lists the payment as sent, and by no other payment', async () => {
    submit = async () => Promise.reject(coded('submit-unknown', { prepared: lastSend().prepared, signed: SIGNED }));
    const { answer } = await open(THREE_DEVICES, { history: [{ ...SENT } as never] });
    // Nothing failed here yet: what the account lists is no outcome of this view.
    expect(mockPanel.settled).toBeUndefined();
    answer({});
    const { done } = await pay();
    await plug(0);
    await plug(1);
    answer({ history: [] });
    await done();
    answer({ history: [], outgoing: [{ txid: 'c'.repeat(64), status: 'queued' } as never] });
    expect(mockPanel.settled).toBeUndefined();
    answer({ history: [], outgoing: [{ ...SENT, status: 'failed' } as never] });
    expect(mockPanel.settled).toBeUndefined();
    answer({ history: [], outgoing: [{ ...SENT, status: 'queued' } as never] });
    expect(mockPanel.settled).toEqual({ ...SENT, alreadySubmitted: true });
    // The next payment has an outcome of its own.
    await pay('open');
    expect(mockPanel.settled).toBeUndefined();
  });

  it('keeps nothing of a payment whose submit fails after the next one started', async () => {
    let refuse!: (error: unknown) => void;
    submit = () => new Promise((_, reject) => (refuse = reject));
    const { answer } = await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    const { prepared } = lastSend();
    await pay('open');
    await act(async () => refuse(coded('submit-unknown', { prepared, signed: SIGNED })));
    await done();
    answer({ outgoing: [{ ...SENT, status: 'queued' } as never] });
    expect(mockPanel.settled).toBeUndefined();
  });

  it('is not stopped by Back while it is on its way', async () => {
    submit = async () => Promise.reject(coded('submit-unknown', { prepared: lastSend().prepared, signed: SIGNED }));
    await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    const failure = await done();
    let sent!: (result: typeof SENT) => void;
    lastSend().sender.submit.mockReturnValueOnce(new Promise((resolve) => (sent = resolve)));
    let outcome!: Promise<unknown>;
    act(() => {
      outcome = (mockPanel.resubmit as (failure: unknown) => Promise<unknown>)(failure);
    });
    act(() => pageBack());
    expect(panelBack).not.toHaveBeenCalled();
    expect(lastSend().sender.cancel).not.toHaveBeenCalled();
    await act(async () => sent(SENT));
    expect(await outcome).toBe(SENT);
  });

  // The lost submit used its confirmation up: the account is read before a new one is asked, and that can take long.
  describe('whose confirmation wallet-api refused', () => {
    async function retry() {
      submit = async () =>
        Promise.reject(
          coded('submit-unknown', {
            prepared: lastSend().prepared,
            signed: SIGNED,
            refusal: { code: 'TransactionConfirmationInvalid' },
          }),
        );
      const opened = await open(THREE_DEVICES);
      const { done } = await pay();
      await plug(0);
      await plug(1);
      const failure = await done();
      let read!: (account: unknown) => void;
      load.mockReturnValueOnce(new Promise((resolve) => (read = resolve)));
      let outcome!: Promise<unknown>;
      act(() => {
        outcome = (mockPanel.resubmit as (failure: unknown) => Promise<unknown>)(failure).catch((error) => error);
      });
      const { preparedId } = lastSend().prepared.prepare;
      const answer = () =>
        act(async () => read(accountView([{ ...opened.wallet, prepared: [{ preparedId } as never] }])));
      return { ...opened, failure, outcome, read: answer };
    }

    it('is confirmed again when the account still lists it as prepared', async () => {
      const { outcome, read } = await retry();
      await read();
      expect(await outcome).toBe(SENT);
      expect(lastSend().sender.confirmAndSubmit).toHaveBeenCalledWith(lastSend().prepared, SIGNED);
    });

    it.each<[string, (view: { unmount: () => void }) => void]>([
      ['the lock or the sign-out', () => setOpenPasskey(undefined)],
      ['another session in its place', () => setOpenPasskey({ ...openSession(), token: 'next' })],
      ['leaving the view', (view) => view.unmount()],
      ['the lost internet', () => lastSend().close()],
    ])('is not confirmed again after %s, and its outcome stays unknown', async (_name, leave) => {
      const { view, failure, outcome, read } = await retry();
      await act(async () => leave(view));
      await read();
      expect(await outcome).toBe(failure);
      expect(lastSend().sender.confirmAndSubmit).not.toHaveBeenCalled();
      expect(lastSend().sender.submit).not.toHaveBeenCalled();
    });

    it('is not confirmed again after its time, and a confirmation that still runs ends with it', async () => {
      jest.useFakeTimers();
      lifetime = 1000;
      const late = await retry();
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await late.read();
      expect(await late.outcome).toBe(late.failure);
      expect(lastSend().sender.confirmAndSubmit).not.toHaveBeenCalled();
      late.view.unmount();

      const running = await retry();
      lastSend().sender.confirmAndSubmit.mockReturnValueOnce(never());
      await running.read();
      expect(lastSend().sender.confirmAndSubmit).toHaveBeenCalledTimes(1);
      expect(lastSend().end).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(lastSend().end).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps the outcome when the account cannot be read after it', async () => {
    await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    load.mockRejectedValueOnce(coded('x'));
    await plug(1);
    expect(await done()).toBe(SENT);
  });
});

// CONTRIBUTING.md, hard rule on events: the outcome says what the newest answer lists of the payment.
describe('the status of a payment whose outcome shows', () => {
  const row = (confirmed: boolean) => ({ history: [{ ...SENT, confirmed } as never] });

  it('follows the account from the submit to the block', async () => {
    const { answer } = await open(THREE_DEVICES);
    expect(mockPanel.sentStatus).toBeUndefined();
    const { done } = await pay();
    await plug(0);
    await plug(1);
    await done();
    expect(mockPanel.sentStatus).toBe('Waiting for confirmation');
    answer(row(false));
    expect(mockPanel.sentStatus).toBe('Waiting for confirmation');
    answer(row(true));
    expect(mockPanel.sentStatus).toBe('Confirmed');
    answer({ outgoing: [{ ...SENT, status: 'rejected' } as never] });
    expect(mockPanel.sentStatus).toBe('Outcome open');
    // Nothing is said of a payment whose wallet the account lists no longer.
    answer(row(true), { listed: false, offered: false });
    expect(mockPanel.sentStatus).toBeNull();
    answer({});
    await pay('open');
    expect(mockPanel.sentStatus).toBeUndefined();
  });

  it.each(['Try again', 'an answer that lists it'])('follows it also after %s settled it', async (way) => {
    submit = async () => Promise.reject(coded('submit-unknown', { prepared: lastSend().prepared, signed: SIGNED }));
    const { answer } = await open(THREE_DEVICES);
    const { done } = await pay();
    await plug(0);
    await plug(1);
    const failure = await done();
    if (way === 'Try again') {
      await act(async () => void (await (mockPanel.resubmit as (failure: unknown) => Promise<unknown>)(failure)));
      expect(mockPanel.settled).toBeUndefined();
    }
    answer(row(true));
    expect(mockPanel.sentStatus).toBe('Confirmed');
  });
});

describe('the send panel of a 2-of-3 wallet', () => {
  it('shows without a page around it', async () => {
    paged = false;
    await open(THREE_DEVICES);
    expect(mockPanel.step).toBeUndefined();
  });

  it('gives the page its Back again when the panel has none', async () => {
    await open(THREE_DEVICES);
    step().setBack(undefined);
    expect(outer.setBack).toHaveBeenLastCalledWith(undefined);
  });

  it('gets what can be sent, the fees and the way out', async () => {
    await open(THREE_DEVICES, { spendable: 60000 });
    expect(mockPanel).toMatchObject({
      availableSats: '60000',
      network: 'mainnet',
      sellDisabled: true,
      onDone,
      // Back of a payment that may have been sent leaves for the wallet.
      onLeave: onDone,
      checkDestination: undefined,
    });
    (mockPanel.loadFees as () => void)();
    expect(mockApi.getBitcoinFees).toHaveBeenCalledWith('Bitcoin');
  });

  it('knows no limit from an answer without it, and asks wallet-api about the recipient where it can', async () => {
    mockDestinationCheck = true;
    await open(THREE_DEVICES, { spendable: undefined });
    expect(mockPanel.availableSats).toBeUndefined();
    (mockPanel.checkDestination as (input: string) => void)('bc1qto');
    expect(mockApi.checkDestination).toHaveBeenCalledWith({ input: 'bc1qto', blockchain: 'Bitcoin' });
  });

  it.each([
    ['the currency of the account', { currency: 'EUR' }, 'EUR'],
    ['CHF for one it does not know', { currency: 'XXX' }, 'CHF'],
  ])('shows fiat values in %s', async (_name, settings, currency) => {
    FeatureFlags.walletDataCentral = true;
    FeatureFlags.walletFiatValues = true;
    mockClient.walletSettings.mockResolvedValue(settings);
    await open(THREE_DEVICES);
    expect(mockPanel.fiat).toMatchObject({ currency, blockchain: 'Bitcoin' });
  });

  it('shows fiat values without the setting of the account, and none while they are off', async () => {
    FeatureFlags.walletDataCentral = true;
    FeatureFlags.walletFiatValues = true;
    mockClient.walletSettings.mockRejectedValue(new Error('network'));
    const { view } = await open(THREE_DEVICES);
    expect(mockPanel.fiat).toMatchObject({ currency: 'CHF' });
    view.unmount();
    FeatureFlags.walletDataCentral = false;
    FeatureFlags.walletFiatValues = false;
    mockClient.walletSettings.mockClear();
    await open(THREE_DEVICES);
    expect(mockPanel.fiat).toBeUndefined();
    expect(mockClient.walletSettings).not.toHaveBeenCalled();
  });
});

// CONTRIBUTING.md, hard rule on events: an open send reads nothing only once. The panel reads the fees, the prices and
// the value of the typed amount again on the live version it gets (passkey-send-live.test.tsx); the view gives it that
// version and reads the display currency again itself.
describe('the send of a 2-of-3 wallet on a change wallet-api reports', () => {
  beforeEach(() => {
    FeatureFlags.walletDataCentral = true;
    FeatureFlags.walletFiatValues = true;
  });

  it('gives the panel each live version', async () => {
    await open(THREE_DEVICES);
    expect(mockPanel.live).toBe(getLiveVersion());
    act(() => publishLiveVersion());
    expect(mockPanel.live).toBe(getLiveVersion());
    const before = mockPanel.live;
    act(() => publishLiveVersion());
    expect(mockPanel.live).not.toBe(before);
  });

  it('reads the display currency again, and shows the new one', async () => {
    await open(THREE_DEVICES);
    expect(mockPanel.fiat).toMatchObject({ currency: 'EUR' });
    expect(mockClient.walletSettings).toHaveBeenCalledTimes(1);
    mockClient.walletSettings.mockResolvedValue({ currency: 'USD' });
    await act(async () => publishLiveVersion());
    expect(mockClient.walletSettings).toHaveBeenCalledTimes(2);
    expect(mockPanel.fiat).toMatchObject({ currency: 'USD' });
  });

  // Point 6 of that rule: what the safety poll finds before an event did is a defect of the event path.
  it('logs a currency that only the safety poll brought, once and without naming it', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await open(THREE_DEVICES);
      await act(async () => publishLiveVersion(true));
      mockClient.walletSettings.mockResolvedValue({ currency: 'USD' });
      await act(async () => publishLiveVersion());
      expect(log).not.toHaveBeenCalled();
      mockClient.walletSettings.mockResolvedValue({ currency: 'CHF' });
      await act(async () => publishLiveVersion(true));
      expect(mockPanel.fiat).toMatchObject({ currency: 'CHF' });
      expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
    } finally {
      log.mockRestore();
    }
  });

  it('keeps the currency when the read of a change fails', async () => {
    await open(THREE_DEVICES);
    mockClient.walletSettings.mockRejectedValue(new Error('network'));
    await act(async () => publishLiveVersion());
    expect(mockClient.walletSettings).toHaveBeenCalledTimes(2);
    expect(mockPanel.fiat).toMatchObject({ currency: 'EUR' });
  });

  it('shows the newest read when an older one answers later', async () => {
    await open(THREE_DEVICES);
    let late!: (settings: { currency: string }) => void;
    mockClient.walletSettings.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    await act(async () => publishLiveVersion());
    mockClient.walletSettings.mockResolvedValue({ currency: 'USD' });
    await act(async () => publishLiveVersion());
    await act(async () => late({ currency: 'CHF' }));
    expect(mockPanel.fiat).toMatchObject({ currency: 'USD' });
  });

  it('reads nothing again while the values are off', async () => {
    FeatureFlags.walletFiatValues = false;
    await open(THREE_DEVICES);
    await act(async () => publishLiveVersion());
    expect(mockClient.walletSettings).not.toHaveBeenCalled();
  });
});
