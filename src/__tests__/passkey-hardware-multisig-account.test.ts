// SWI-2: the own-key wallets are there only when wallet-api says so twice, by its feature `ultra` and by `ownKeys`.
const mockAccount = jest.fn();
const mockRegister = jest.fn();
let mockFeature = true;
let mockLive = 0;
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  useWalletFeature: (name: string) => name === 'ultra' && mockFeature,
}));
jest.mock('../components/home/wallet/passkey-live', () => ({ useLiveVersion: () => mockLive }));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    ultraAccount: (...args: unknown[]) => mockAccount(...args),
    ultraRegister: (...args: unknown[]) => mockRegister(...args),
  }),
}));

import { act, renderHook } from '@testing-library/react';
import type { WalletUltraAccount } from '@dfx.swiss/core';
import { registerKeySet, useOwnKeys } from '../components/home/wallet/passkey-hardware-multisig-account';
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
  mockAccount.mockResolvedValue(accountView([SET]));
});
afterEach(() => setOpenPasskey(undefined));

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
