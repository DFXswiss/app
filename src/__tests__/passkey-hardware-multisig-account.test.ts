// SWI-2: the own-key wallets are there only when wallet-api says so twice, by its feature `ultra` and by `ownKeys`.
const mockAccount = jest.fn();
const mockRegister = jest.fn();
let mockFeature = true;
let mockLive = 0;
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  useWalletFeature: (name: string) => name === 'ultra' && mockFeature,
}));
let mockPolled = false;
jest.mock('../components/home/wallet/passkey-live', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-live'),
  useLiveVersion: () => mockLive,
  liveVersionPolled: () => mockPolled,
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    ultraAccount: (...args: unknown[]) => mockAccount(...args),
    ultraRegister: (...args: unknown[]) => mockRegister(...args),
  }),
}));

import { act, renderHook } from '@testing-library/react';
import type { WalletUltraAccount } from '@dfx.swiss/core';
import {
  ownKeysRetryDelay,
  registerKeySet,
  useOwnKeys,
} from '../components/home/wallet/passkey-hardware-multisig-account';
import { LOST_LIVE_EVENT } from '../components/home/wallet/passkey-live';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { THREE_DEVICES, WITH_WALLET, accountView, coded, listed } from '../test-utils/multisig';

const session = (token = 'one'): OpenPasskey => ({ token, credentialId: 'AQID', bitcoinNetwork: 'mainnet' });
const SET = listed(THREE_DEVICES);
const NONE = { offered: false, wallets: [], failed: false };

async function open(first = session(), online = true) {
  setOpenPasskey(first);
  const view = renderHook(({ current, on }) => useOwnKeys(current, on), {
    initialProps: { current: first, on: online },
  });
  await act(async () => undefined);
  return view;
}

beforeEach(() => {
  jest.resetAllMocks();
  mockFeature = true;
  mockLive = 0;
  mockPolled = false;
  mockAccount.mockResolvedValue(accountView([SET]));
});
afterEach(() => {
  jest.useRealTimers();
  setOpenPasskey(undefined);
});

// The next version of wallet-api's events, as an event raises it or, with `polled`, the safety poll alone.
async function news(view: Awaited<ReturnType<typeof open>>, polled = false, current = session()) {
  mockLive += 1;
  mockPolled = polled;
  view.rerender({ current, on: true });
  await act(async () => undefined);
}

const wait = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
    for (let round = 0; round < 10; round++) await Promise.resolve();
  });

// CONTRIBUTING.md, hard rule on events: the news of a change never waits for the next change.
describe('a read of the own-key wallets that fails after an event', () => {
  const PAID = { ...SET, spendable: 1 };

  it('is repeated by itself until one answers, and not after it', async () => {
    jest.useFakeTimers();
    const view = await open();
    mockAccount
      .mockRejectedValueOnce(coded('x', { statusCode: 503 }))
      .mockRejectedValueOnce(coded('x', { statusCode: 503 }))
      .mockResolvedValueOnce(accountView([PAID]));
    await news(view);
    expect(mockAccount).toHaveBeenCalledTimes(2);
    expect(view.result.current).toMatchObject({ wallets: [SET], failed: true });
    // Not before its time, then once.
    await wait(ownKeysRetryDelay(1) - 1);
    expect(mockAccount).toHaveBeenCalledTimes(2);
    await wait(1);
    expect(mockAccount).toHaveBeenCalledTimes(3);
    expect(view.result.current).toMatchObject({ wallets: [SET], failed: true });
    await wait(ownKeysRetryDelay(2));
    expect(mockAccount).toHaveBeenCalledTimes(4);
    expect(view.result.current).toMatchObject({ wallets: [PAID], failed: false });
    await wait(10 * 60_000);
    expect(mockAccount).toHaveBeenCalledTimes(4);
  });

  it('is repeated also when it is the first one of the page', async () => {
    jest.useFakeTimers();
    mockAccount.mockRejectedValueOnce(coded('x', { statusCode: 503 }));
    const view = await open();
    expect(view.result.current).toMatchObject({ offered: false, failed: true });
    await wait(ownKeysRetryDelay(1));
    expect(view.result.current).toMatchObject({ offered: true, wallets: [SET], failed: false });
  });

  it('waits longer each time, up to half a minute', () => {
    expect([1, 2, 3, 5, 6, 40].map(ownKeysRetryDelay)).toEqual([1000, 2000, 4000, 16000, 30000, 30000]);
  });

  it.each([
    ['the page closed', (view: Awaited<ReturnType<typeof open>>) => view.unmount()],
    [
      'the internet was lost',
      (view: Awaited<ReturnType<typeof open>>) => view.rerender({ current: session(), on: false }),
    ],
    ['the session ended', () => setOpenPasskey(undefined)],
  ])('is not repeated after %s', async (_name, end) => {
    jest.useFakeTimers();
    const view = await open();
    mockAccount.mockRejectedValue(coded('x', { statusCode: 503 }));
    await news(view);
    expect(mockAccount).toHaveBeenCalledTimes(2);
    end(view);
    await wait(10 * 60_000);
    expect(mockAccount).toHaveBeenCalledTimes(2);
  });

  it('is not repeated once a read of somebody else has answered', async () => {
    jest.useFakeTimers();
    const view = await open();
    mockAccount.mockRejectedValueOnce(coded('x', { statusCode: 503 }));
    await news(view);
    await act(async () => void (await view.result.current.load()));
    expect(view.result.current.failed).toBe(false);
    await wait(10 * 60_000);
    expect(mockAccount).toHaveBeenCalledTimes(3);
  });

  it('is not repeated when wallet-api answers that it has no such wallets', async () => {
    jest.useFakeTimers();
    const view = await open();
    mockAccount.mockRejectedValue(coded('WalletFeatureDisabled'));
    await news(view);
    await wait(10 * 60_000);
    expect(mockAccount).toHaveBeenCalledTimes(2);
  });

  it('is not repeated once a read of somebody else was answered that it has no such wallets', async () => {
    jest.useFakeTimers();
    const view = await open();
    mockAccount
      .mockRejectedValueOnce(coded('x', { statusCode: 503 }))
      .mockRejectedValue(coded('x', { statusCode: 404 }));
    await news(view);
    await act(async () => void (await view.result.current.load().catch(() => undefined)));
    expect(view.result.current.offered).toBe(false);
    await wait(10 * 60_000);
    expect(mockAccount).toHaveBeenCalledTimes(3);
  });

  it('keeps the newest success that arrives after it, and stays failed until a newer read answers', async () => {
    jest.useFakeTimers();
    const view = await open();
    let late!: (answer: WalletUltraAccount) => void;
    mockAccount.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    let older!: Promise<unknown>;
    act(() => {
      older = view.result.current.load();
    });
    // Asked after it, answered before it, and failed.
    mockAccount.mockRejectedValueOnce(coded('x', { statusCode: 503 }));
    await news(view);
    expect(view.result.current).toMatchObject({ wallets: [SET], failed: true });
    await act(async () => late(accountView([PAID])));
    await older;
    // The account is the newest one that answered; the read after it still failed.
    expect(view.result.current).toMatchObject({ wallets: [PAID], failed: true });
    mockAccount.mockResolvedValue(accountView([PAID]));
    await wait(ownKeysRetryDelay(1));
    expect(view.result.current).toMatchObject({ wallets: [PAID], failed: false });
  });

  it('never puts an older success over a newer one', async () => {
    const view = await open();
    let late!: (answer: WalletUltraAccount) => void;
    mockAccount.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    let older!: Promise<unknown>;
    act(() => {
      older = view.result.current.load();
    });
    mockAccount.mockResolvedValueOnce(accountView([PAID]));
    await news(view);
    await act(async () => late(accountView([SET])));
    await older;
    expect(view.result.current).toMatchObject({ wallets: [PAID], failed: false });
  });
});

// Some changes the page makes itself and wallet-api reports no event for, such as the release of a prepared payment.
describe('a read a view asks for until it is answered', () => {
  const PAID = { ...SET, spendable: 1 };
  const ask = (view: Awaited<ReturnType<typeof open>>) => act(async () => view.result.current.loadUntilAnswered());

  it('is sent at once, repeated with the growing delay, and not after its answer', async () => {
    jest.useFakeTimers();
    const view = await open();
    mockAccount
      .mockRejectedValueOnce(coded('x', { statusCode: 503 }))
      .mockRejectedValueOnce(coded('x', { statusCode: 503 }))
      .mockResolvedValue(accountView([PAID]));
    await ask(view);
    expect(mockAccount).toHaveBeenCalledTimes(2);
    expect(view.result.current).toMatchObject({ wallets: [SET], failed: true });
    await wait(ownKeysRetryDelay(1));
    expect(mockAccount).toHaveBeenCalledTimes(3);
    await wait(ownKeysRetryDelay(2) - 1);
    expect(mockAccount).toHaveBeenCalledTimes(3);
    await wait(1);
    expect(view.result.current).toMatchObject({ wallets: [PAID], failed: false });
    await wait(10 * 60_000);
    expect(mockAccount).toHaveBeenCalledTimes(4);
  });

  it('takes the place of the repetition that waits, so one timer stands', async () => {
    jest.useFakeTimers();
    const view = await open();
    mockAccount.mockRejectedValue(coded('x', { statusCode: 503 }));
    await news(view);
    await ask(view);
    expect(mockAccount).toHaveBeenCalledTimes(3);
    await wait(ownKeysRetryDelay(1));
    expect(mockAccount).toHaveBeenCalledTimes(4);
  });

  it('waits for the internet', async () => {
    const view = await open();
    view.rerender({ current: session(), on: false });
    await ask(view);
    expect(mockAccount).toHaveBeenCalledTimes(1);
    view.rerender({ current: session(), on: true });
    await act(async () => undefined);
    expect(mockAccount).toHaveBeenCalledTimes(2);
  });
});

// CONTRIBUTING.md, hard rule on events, point 6: what the safety poll detects is a defect of the event path.
describe('a change of the own-key wallets that the safety poll finds', () => {
  const PAID = { ...SET, spendable: 1 };
  let log: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => log.mockRestore());

  it('is logged as a defect of the event path, once', async () => {
    const view = await open();
    mockAccount.mockResolvedValue(accountView([PAID]));
    await news(view, true);
    expect(view.result.current.wallets).toEqual([PAID]);
    // The one sentence, without any data of the wallet.
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
    // The same answer once more is no change.
    await news(view, true);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('is not logged when the poll reads what is shown, nor for the time wallet-api compared the chain', async () => {
    const view = await open();
    await news(view, true);
    mockAccount.mockResolvedValue(accountView([{ ...SET, syncedAt: '2027-01-01T00:00:00.000Z' } as never]));
    await news(view, true);
    expect(mockAccount).toHaveBeenCalledTimes(3);
    expect(log).not.toHaveBeenCalled();
  });

  it('is not logged for a change an event, the focus or the page itself reads', async () => {
    const view = await open();
    mockAccount.mockResolvedValue(accountView([PAID]));
    await news(view);
    mockAccount.mockResolvedValue(accountView([SET]));
    await act(async () => void (await view.result.current.load()));
    expect(log).not.toHaveBeenCalled();
  });

  it('is logged when the poll finds it with the read that is repeated after a failure', async () => {
    jest.useFakeTimers();
    const view = await open();
    mockAccount.mockRejectedValueOnce(coded('x', { statusCode: 503 })).mockResolvedValue(accountView([PAID]));
    await news(view, true);
    expect(log).not.toHaveBeenCalled();
    await wait(ownKeysRetryDelay(1));
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
  });

  it.each([
    ['its 404', coded('DescriptorNotRegistered', { statusCode: 404 })],
    ['its feature switched off', coded('WalletFeatureDisabled')],
  ])('is logged when the poll finds that wallet-api took the shown wallets back with %s', async (_name, refusal) => {
    const view = await open();
    expect(view.result.current.wallets).toEqual([SET]);
    mockAccount.mockRejectedValue(refusal);
    await news(view, true);
    expect(view.result.current).toMatchObject({ offered: false, wallets: [] });
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
  });

  it('is not logged when an event brings that refusal, nor when the poll finds it with nothing shown', async () => {
    mockAccount.mockRejectedValue(coded('WalletFeatureDisabled'));
    const first = await open();
    await news(first, true);
    first.unmount();
    mockAccount.mockResolvedValueOnce(accountView([SET]));
    const view = await open(session('two'));
    mockAccount.mockRejectedValue(coded('WalletFeatureDisabled'));
    await news(view, false, session('two'));
    expect(view.result.current.wallets).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  it('is not logged for the first answer of a page or of a session', async () => {
    mockPolled = true;
    const view = await open();
    setOpenPasskey(session('two'));
    mockAccount.mockResolvedValue(accountView([PAID]));
    view.rerender({ current: session('two'), on: true });
    await act(async () => undefined);
    expect(view.result.current.wallets).toEqual([PAID]);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('the own-key wallets of the account', () => {
  it('offers them with the feature and the signal of the answer', async () => {
    const { result } = await open();
    expect(mockAccount).toHaveBeenCalledWith(expect.objectContaining({ token: 'one' }));
    expect(result.current).toMatchObject({ offered: true, wallets: [SET], failed: false });
  });

  it('asks wallet-api nothing while its feature is off, and nothing without internet', async () => {
    mockFeature = false;
    expect((await open()).result.current).toMatchObject(NONE);
    mockFeature = true;
    const view = await open(session(), false);
    expect(view.result.current).toMatchObject(NONE);
    expect(mockAccount).not.toHaveBeenCalled();
    view.rerender({ current: session(), on: true });
    await act(async () => undefined);
    expect(view.result.current.offered).toBe(true);
  });

  it.each([
    ['an answer without the signal', () => mockAccount.mockResolvedValue({ wallets: [SET] })],
    [
      'an answer whose signal is not true',
      () => mockAccount.mockResolvedValue({ wallets: [SET], ownKeys: 'true' } as never),
    ],
    ['a route that does not exist', () => mockAccount.mockRejectedValue(coded('NotFound', { statusCode: 404 }))],
  ])('does not offer them for %s, and does not ask again while the page is open', async (_name, prepare) => {
    prepare();
    const view = await open();
    expect(view.result.current.offered).toBe(false);
    mockLive = 1;
    view.rerender({ current: session(), on: true });
    view.rerender({ current: session(), on: false });
    view.rerender({ current: session(), on: true });
    await act(async () => undefined);
    expect(mockAccount).toHaveBeenCalledTimes(1);
    // Another session may have them, and so may the same one once the page is opened anew.
    setOpenPasskey(session('two'));
    view.rerender({ current: session('two'), on: true });
    await act(async () => undefined);
    expect(mockAccount).toHaveBeenCalledTimes(2);
    view.unmount();
    mockAccount.mockResolvedValue(accountView([SET]));
    expect((await open()).result.current.offered).toBe(true);
  });

  it('asks again after a first load that failed for another reason', async () => {
    mockAccount.mockRejectedValueOnce(coded('x', { statusCode: 503 }));
    const view = await open();
    expect(view.result.current).toMatchObject({ offered: false, failed: true });
    mockLive = 1;
    view.rerender({ current: session(), on: true });
    await act(async () => undefined);
    expect(view.result.current).toMatchObject({ offered: true, wallets: [SET], failed: false });
  });

  it('reads them again with every change wallet-api reports, and keeps them when that fails', async () => {
    const view = await open();
    mockAccount.mockRejectedValueOnce(coded('x'));
    mockLive = 1;
    view.rerender({ current: session(), on: true });
    await act(async () => undefined);
    expect(mockAccount).toHaveBeenCalledTimes(2);
    expect(view.result.current).toMatchObject({ offered: true, wallets: [SET], failed: true });
    await act(async () => {
      await view.result.current.load();
    });
    expect(view.result.current.failed).toBe(false);
  });

  it.each([
    ['without the signal', () => mockAccount.mockResolvedValueOnce({ wallets: [SET] })],
    ['404', () => mockAccount.mockRejectedValueOnce(coded('NotFound', { statusCode: 404 }))],
    ['that its feature is off', () => mockAccount.mockRejectedValueOnce(coded('WalletFeatureDisabled'))],
  ])('takes back what it offered when wallet-api answers %s later, and asks no more', async (_name, prepare) => {
    const view = await open();
    expect(view.result.current.offered).toBe(true);
    prepare();
    mockLive = 1;
    view.rerender({ current: session(), on: true });
    await act(async () => undefined);
    expect(view.result.current.offered).toBe(false);
    mockLive = 2;
    view.rerender({ current: session(), on: true });
    await act(async () => undefined);
    expect(mockAccount).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a lock', undefined],
    ['another sign-in', session('two')],
  ])('sends nothing for its session after %s', async (_name, next) => {
    const { result } = await open();
    setOpenPasskey(next);
    await expect(result.current.load()).rejects.toMatchObject({ code: 'sign-check-refused' });
    expect(mockAccount).toHaveBeenCalledTimes(1);
  });

  it('hands a failure to the one who asked', async () => {
    const { result } = await open();
    const failure = coded('x');
    mockAccount.mockRejectedValueOnce(failure);
    await act(async () => {
      await expect(result.current.load()).rejects.toBe(failure);
    });
  });

  it('shows the newest answer when an older one comes later', async () => {
    const { result } = await open();
    let late!: (answer: WalletUltraAccount) => void;
    mockAccount.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    let older!: Promise<unknown>;
    act(() => {
      older = result.current.load();
    });
    mockAccount.mockResolvedValueOnce(accountView([]));
    await act(async () => {
      await result.current.load();
    });
    await act(async () => late(accountView([SET])));
    await older;
    expect(result.current.wallets).toEqual([]);
  });

  it('shows nothing of one session in another, nor after a lock', async () => {
    const view = await open();
    let late!: (answer: WalletUltraAccount) => void;
    mockAccount.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    let ended: unknown;
    act(() => void view.result.current.load().catch((error) => (ended = error)));
    mockAccount.mockReturnValueOnce(new Promise(() => undefined));
    setOpenPasskey(session('two'));
    view.rerender({ current: session('two'), on: true });
    expect(view.result.current).toMatchObject(NONE);
    await act(async () => late(accountView([SET])));
    expect(view.result.current).toMatchObject(NONE);
    // The one who asked goes on with nothing of the session that ended.
    expect(ended).toMatchObject({ code: 'sign-check-refused' });

    // The first answer of the new session fails: nothing of the one before is kept with it.
    mockAccount.mockRejectedValueOnce(coded('x'));
    await act(async () => {
      await view.result.current.load().catch(() => undefined);
    });
    expect(view.result.current).toMatchObject({ offered: false, wallets: [], failed: true });
  });

  // MS-3: a BitBox02 takes another set of keys as a new wallet, and the address of that set fits it.
  describe('whose keys wallet-api names anew', () => {
    const OTHER = { ...SET, descriptor: WITH_WALLET.descriptor };
    const answer = async (view: Awaited<ReturnType<typeof open>>, ...wallets: (typeof SET)[]) => {
      mockAccount.mockResolvedValueOnce(accountView(wallets));
      let account!: WalletUltraAccount;
      await act(async () => {
        account = await view.result.current.load();
      });
      return account;
    };

    it('are taken out of every answer until it names the known ones again', async () => {
      const view = await open();
      const second = { ...OTHER, id: 'set-2' };
      expect((await answer(view, OTHER, second)).wallets).toEqual([second]);
      expect(view.result.current).toMatchObject({ offered: true, wallets: [second], changed: ['set-1'] });
      // A wallet that left the account in between is still known.
      await answer(view);
      expect(view.result.current).toMatchObject({ wallets: [], changed: [] });
      await answer(view, OTHER);
      expect(view.result.current).toMatchObject({ wallets: [], changed: ['set-1'] });
      await answer(view, SET);
      expect(view.result.current).toMatchObject({ wallets: [SET], changed: [] });
    });

    it('are refused on a page that is opened anew in the same session, and read anew in the next one', async () => {
      (await open()).unmount();
      mockAccount.mockResolvedValue(accountView([OTHER]));
      const again = await open();
      expect(again.result.current).toMatchObject({ wallets: [], changed: ['set-1'] });
      again.unmount();
      setOpenPasskey(undefined);
      expect((await open()).result.current).toMatchObject({ wallets: [OTHER], changed: [] });
    });

    it('are refused already in the first answer after this tab registered the wallet', async () => {
      mockAccount.mockResolvedValue(accountView([]));
      const view = await open();
      mockRegister.mockResolvedValue({ id: 'set-1' });
      const proof = { challengeId: 'c', proofs: [] };
      await expect(registerKeySet(session(), SET.descriptor, proof)).resolves.toBe('set-1');
      expect(mockRegister).toHaveBeenCalledWith(session(), SET.descriptor, proof);
      await answer(view, OTHER);
      expect(view.result.current).toMatchObject({ wallets: [], changed: ['set-1'] });
    });

    it('are not kept of a registration that is answered after its session', async () => {
      let stored!: (answer: { id: string }) => void;
      mockRegister.mockReturnValue(new Promise((resolve) => (stored = resolve)));
      setOpenPasskey(session());
      const registering = registerKeySet(session(), SET.descriptor);
      setOpenPasskey(session('two'));
      stored({ id: 'set-1' });
      await registering;
      mockAccount.mockResolvedValue(accountView([OTHER]));
      expect((await open(session('two'))).result.current).toMatchObject({ wallets: [OTHER], changed: [] });
    });
  });
});
