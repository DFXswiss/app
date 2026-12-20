// The adapter of the Waystone network of the main wallet (util/waystone-wallet.ts): where it opens the wallet's stable
// Waystone wallet of @dfx.swiss/wallet (DFXswiss/packages#387), what it hands the package, and how it reads wallet-api's
// answers. The package's WaystoneSharedWallet is replaced by a stand-in with its contract (its own tests are the
// package's); the adapter takes it by its named export.
const mockMake = jest.fn();
jest.mock('@dfx.swiss/wallet', () => ({
  // A plain constructor (the test setup resets jest.fn implementations): constructed with `new`, the object mockMake
  // answers is the instance.
  WaystoneSharedWallet: function WaystoneSharedWallet(options: unknown) {
    return mockMake(options, new.target);
  },
}));
const mockEnv = jest.fn();
jest.mock('../components/home/wallet/passkey-host', () => ({
  walletEnvForHost: (...args: unknown[]) => mockEnv(...args),
}));
const mockBuild = { value: 'dev' };
jest.mock('../config/feature-flags', () => ({
  get FEATURE_ENVIRONMENT() {
    return mockBuild.value;
  },
}));

import { WaystoneSharedWallet, type KeyRing } from '@dfx.swiss/wallet';
import {
  openWaystoneWallet,
  waystoneBalance,
  waystoneEnvironmentAllowed,
  waystoneExplorerLink,
  waystoneIncoming,
  waystoneMode,
  waystoneSwitchOn,
  waystoneWelcomeGrant,
  WAYSTONE_DESTINATION,
  type WaystoneAccount,
  type WaystoneConfig,
  type WaystoneConfirmable,
} from '../util/waystone-wallet';

// wallet-api's config answer, as far as the adapter reads it (the families do not matter here).
const CONFIG = { families: {}, features: { waystoneRegtest: true } } as unknown as WaystoneConfig;
const KEYS = { wiped: false } as unknown as KeyRing;
const PAYMENT: WaystoneConfirmable = {
  blockchain: 'BitcoinRegtest',
  version: 'waystone-shared/v1' as WaystoneConfirmable['version'],
  prepareId: 'prep-1',
  txid: 'ab'.repeat(32),
  from: 'bcrt1zown',
  destination: 'bcrt1zdest',
  amountSats: 2_000,
  feeSats: 1_000,
  changeSats: 7_000,
};

function apiWith() {
  return {
    waystoneLiveAddress: jest.fn().mockResolvedValue('address'),
    waystoneLiveAccount: jest.fn().mockResolvedValue('account'),
    waystoneLivePrepare: jest.fn().mockResolvedValue('prepare'),
    waystoneLiveSubmit: jest.fn().mockResolvedValue('submit'),
    waystoneLiveFaucet: jest.fn(),
  };
}

type Options = {
  api: Record<string, (...args: unknown[]) => Promise<unknown>>;
  confirmPayment: (p: WaystoneConfirmable) => Promise<unknown>;
} & Record<string, unknown>;

// The stand-in of WaystoneSharedWallet for the next construction: records its options and answers with the given
// behaviour, or refuses as the package's constructor does.
function packageWith(
  behaviour: Partial<Record<'address' | 'account' | 'send' | 'dispose', jest.Mock>> = {},
  refuse?: unknown,
) {
  const made: Options[] = [];
  mockMake.mockImplementation((options: Options) => {
    if (refuse) throw refuse;
    made.push(options);
    return {
      ownAddress: 'bcrt1zown',
      address: behaviour.address ?? jest.fn().mockResolvedValue({ address: 'bcrt1zown', welcomeGrant: null }),
      account: behaviour.account ?? jest.fn().mockResolvedValue({ address: 'bcrt1zown' }),
      send:
        behaviour.send ??
        jest.fn().mockResolvedValue({ paymentId: 'p', txid: 't', status: 'queued', confirmedTxid: 't' }),
      dispose: behaviour.dispose ?? jest.fn(),
    };
  });
  return { made };
}

function refusal(code: string, retryAfter?: number) {
  return Object.assign(new Error(code), { code, ...(retryAfter === undefined ? {} : { cause: { retryAfter } }) });
}

beforeEach(() => {
  mockEnv.mockReturnValue('dev');
  mockBuild.value = 'dev';
  mockMake.mockReset();
});

describe('where Waystone runs', () => {
  it('runs only for a DEV or test build on the DEV host itself', () => {
    expect(waystoneEnvironmentAllowed()).toBe(true);
    // The page's own host decides, without the mapping of a local page onto the API it talks to.
    expect(mockEnv).toHaveBeenCalledWith(window.location.hostname, '');
    for (const env of ['loc', 'stg', 'prd']) {
      mockEnv.mockReturnValue(env);
      expect(waystoneEnvironmentAllowed()).toBe(false);
    }
    mockEnv.mockReturnValue('dev');
    // The harness's test build on the DEV host runs it; a local build is no DEV, nor STG or PRD.
    mockBuild.value = 'test';
    expect(waystoneEnvironmentAllowed()).toBe(true);
    for (const build of ['loc', 'stg', 'prd']) {
      mockBuild.value = build;
      expect(waystoneEnvironmentAllowed()).toBe(false);
    }
    mockBuild.value = 'test';
    mockEnv.mockReturnValue('loc');
    expect(waystoneEnvironmentAllowed()).toBe(false);
  });

  it.each([
    ['on', CONFIG, true],
    ['off', { features: { waystoneRegtest: false } }, false],
    ['as text', { features: { waystoneRegtest: 'true' } }, false],
    ['absent', { features: {} }, false],
    ['without features', { families: {} }, false],
    ['with features null', { features: null }, false],
    ['not loaded', undefined, false],
    // The wallet's one switch reader counts only a switch wallet-api names itself.
    ['only inherited', { features: Object.create({ waystoneRegtest: true }) }, false],
  ])('reads the switch %s', (_case, config, on) => {
    expect(waystoneSwitchOn(config)).toBe(on);
  });

  it("constructs the package's WaystoneSharedWallet, its named export, with new", () => {
    packageWith();
    expect(openWaystoneWallet({ api: apiWith(), config: CONFIG, keys: KEYS, confirm: jest.fn() }).kind).toBe('open');
    expect(mockMake).toHaveBeenCalledTimes(1);
    // `new.target` of the call: the class itself, so it was constructed, not called.
    expect(mockMake.mock.calls[0][1]).toBe(WaystoneSharedWallet);
  });
});

describe('openWaystoneWallet', () => {
  const confirm = jest.fn();

  it.each([
    ['environment', () => mockEnv.mockReturnValue('stg'), {}],
    ['switch-off', () => undefined, { config: { features: {} } as unknown as WaystoneConfig }],
    ['locked', () => undefined, { keys: undefined }],
    ['locked', () => undefined, { keys: { wiped: true } as unknown as KeyRing }],
    ['client', () => undefined, { api: { waystoneLiveAddress: jest.fn() } }],
    ['client', () => undefined, { api: null }],
  ] as const)('answers %s and makes no wallet', (reason, arrange, overrides) => {
    arrange();
    const { made } = packageWith();
    expect(openWaystoneWallet({ api: apiWith(), config: CONFIG, keys: KEYS, confirm, ...overrides })).toEqual({
      kind: 'unavailable',
      reason,
    });
    expect(made).toHaveLength(0);
  });

  it.each([
    ['waystone-shared-unavailable', 'environment'],
    ['waystone-regtest-unavailable', 'environment'],
    ['waystone-feature-disabled', 'switch-off'],
    ['waystone-shared-locked', 'locked'],
    ['waystone-shared-key-type', 'package'],
    ['something else', 'package'],
  ])('answers the refusal %s of the package as %s', (code, reason) => {
    packageWith({}, refusal(code));
    expect(openWaystoneWallet({ api: apiWith(), config: CONFIG, keys: KEYS, confirm })).toEqual({
      kind: 'unavailable',
      reason,
    });
  });

  it('hands the package only the four calls of the session, the key ring, DEV with its regtest list, the config and the confirmation', async () => {
    const api = apiWith();
    const { made } = packageWith();
    const opened = openWaystoneWallet({ api, config: CONFIG, keys: KEYS, confirm });
    expect(opened.kind).toBe('open');
    const options = made[0];
    expect(Object.keys(options.api).sort()).toEqual([
      'waystoneLiveAccount',
      'waystoneLiveAddress',
      'waystoneLivePrepare',
      'waystoneLiveSubmit',
    ]);
    expect(options.keys).toBe(KEYS);
    expect(options.env).toBe('dev');
    // Regtest for Waystone alone, on DEV only.
    expect(options.regtestEnvs).toEqual(['dev']);
    expect(options.config).toBe(CONFIG);
    await options.api.waystoneLiveAddress({ stableAddress: true });
    expect(api.waystoneLiveAddress).toHaveBeenCalledWith({ stableAddress: true });
    // Each call reaches the client on its own object (Jest records the `this` of every call in `mock.instances`).
    await options.api.waystoneLiveAccount();
    expect(api.waystoneLiveAccount.mock.instances[0]).toBe(api);
    await options.api.waystoneLivePrepare({ to: 'bcrt1zother', amountSats: 1000 });
    expect(api.waystoneLivePrepare).toHaveBeenCalledWith({ to: 'bcrt1zother', amountSats: 1000 });
    await options.api.waystoneLiveSubmit({ prepareId: 'prep-1' });
    expect(api.waystoneLiveSubmit).toHaveBeenCalledWith({ prepareId: 'prep-1' });

    // The package's confirmPayment reaches the caller's confirm with the payment, and its answer goes back unchanged.
    const confirmation = { signature: 'sig' };
    confirm.mockResolvedValue(confirmation);
    await expect(options.confirmPayment(PAYMENT)).resolves.toBe(confirmation);
    expect(confirm).toHaveBeenCalledWith(PAYMENT);
    confirm.mockRejectedValue(new Error('cancelled'));
    await expect(options.confirmPayment(PAYMENT)).rejects.toThrow('cancelled');
  });

  it('answers each call of the package as a result, its refusals by code with wallet-api retryAfter', async () => {
    const send = jest
      .fn()
      .mockRejectedValueOnce(refusal('waystone-live-utxo-locked', 30))
      .mockRejectedValueOnce(refusal('waystone-shared-confirmation-refused'))
      .mockRejectedValueOnce(new Error('unknown'))
      .mockRejectedValueOnce('not an object')
      .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'waystone-live-utxo-locked', cause: 'text' }))
      .mockResolvedValue({ paymentId: 'p', txid: 't', status: 'queued', confirmedTxid: 't' });
    const dispose = jest.fn(() => {
      throw new Error('gone');
    });
    packageWith({ send, dispose });
    const opened = openWaystoneWallet({ api: apiWith(), config: CONFIG, keys: KEYS, confirm });
    if (opened.kind !== 'open') throw new Error('not open');
    const { wallet } = opened;

    expect(wallet.ownAddress).toBe('bcrt1zown');
    await expect(wallet.address()).resolves.toEqual({
      kind: 'ok',
      value: { address: 'bcrt1zown', welcomeGrant: null },
    });
    await expect(wallet.account()).resolves.toEqual({ kind: 'ok', value: { address: 'bcrt1zown' } });
    const request = { destination: 'bcrt1zdest', amountSats: 2000 };
    await expect(wallet.send(request)).resolves.toEqual({
      kind: 'error',
      code: 'waystone-live-utxo-locked',
      retryAfter: 30,
    });
    await expect(wallet.send(request)).resolves.toEqual({
      kind: 'error',
      code: 'waystone-shared-confirmation-refused',
    });
    await expect(wallet.send(request)).resolves.toEqual({ kind: 'error', code: 'failed' });
    // A thrown value that is no object, and a cause without retryAfter.
    await expect(wallet.send(request)).resolves.toEqual({ kind: 'error', code: 'failed' });
    await expect(wallet.send(request)).resolves.toEqual({ kind: 'error', code: 'waystone-live-utxo-locked' });
    await expect(wallet.send(request)).resolves.toEqual({
      kind: 'ok',
      value: { paymentId: 'p', txid: 't', status: 'queued', confirmedTxid: 't' },
    });
    expect(send).toHaveBeenCalledWith(request);

    // wallet-api's 409 of a locked stable address: the package answers waystone-request-failed with wallet-api's error
    // as the cause; the adapter names it by its own code. Another cause code stays the package's code.
    const address = jest
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('x'), {
          code: 'waystone-request-failed',
          cause: { code: 'WaystoneStableAddressLocked', statusCode: 409 },
        }),
      )
      .mockRejectedValueOnce(
        Object.assign(new Error('x'), { code: 'waystone-request-failed', cause: { code: 'SomethingElse' } }),
      );
    packageWith({ address });
    const locked = openWaystoneWallet({ api: apiWith(), config: CONFIG, keys: KEYS, confirm });
    if (locked.kind !== 'open') throw new Error('not open');
    await expect(locked.wallet.address()).resolves.toEqual({ kind: 'error', code: 'waystone-stable-address-locked' });
    await expect(locked.wallet.address()).resolves.toEqual({ kind: 'error', code: 'waystone-request-failed' });

    // Leaving never throws.
    expect(() => wallet.dispose()).not.toThrow();
    expect(dispose).toHaveBeenCalled();
  });
});

describe("reading wallet-api's answers", () => {
  const account = (patch: Record<string, unknown> = {}) =>
    ({
      address: 'bcrt1zown',
      keyType: 'secp521r1',
      balanceSats: 999_999,
      utxos: [
        { txid: 'aa'.repeat(32), vout: 0, amountSats: 10_000, height: 101, confirmations: 3 },
        { txid: 'bb'.repeat(32), vout: 1, amountSats: 2_500, height: 0, confirmations: 0 },
      ],
      faucet: { remaining: 0, nextAt: null, requests: [] },
      payments: [],
      node: { status: 'ok', height: 103 },
      explorerUrl: 'https://waystone.info/',
      mode: 'shared',
      ...patch,
    }) as unknown as WaystoneAccount;

  it('reads the mode only as shared or isolated', () => {
    expect(waystoneMode(account())).toBe('shared');
    expect(waystoneMode(account({ mode: 'isolated' }))).toBe('isolated');
    for (const mode of [undefined, null, 'Shared', 'public', 1])
      expect(waystoneMode(account({ mode }))).toBeUndefined();
    expect(waystoneMode(undefined)).toBeUndefined();
  });

  it('counts the coins only, confirmed and not yet confirmed apart, never balanceSats or the grant', () => {
    const answer = account({
      welcomeGrant: {
        status: 'queued',
        amountSats: 10_000,
        address: 'bcrt1zown',
        txid: null,
        height: null,
        confirmations: null,
        reason: null,
      },
    });
    expect(waystoneBalance(answer)).toEqual({ confirmedSats: 10_000, unconfirmedSats: 2_500 });
    expect(waystoneBalance(account({ utxos: [] }))).toEqual({ confirmedSats: 0, unconfirmedSats: 0 });
  });

  it('reads the incoming outputs only in their known shape, and none from a wallet-api without them', () => {
    const row = { txid: 'aa'.repeat(32), vout: 0, amountSats: 5_000, height: 110, confirmations: 2, kind: 'received' };
    expect(
      waystoneIncoming(
        account({
          incoming: [
            row,
            null,
            'row',
            { ...row, kind: 'faucet' },
            { ...row, amountSats: '5000' },
            { ...row, vout: undefined },
            { ...row, height: null },
            { ...row, confirmations: '2' },
            { ...row, txid: 1 },
          ],
        }),
      ),
    ).toEqual([row]);
    expect(waystoneIncoming(account())).toEqual([]);
    expect(waystoneIncoming(account({ incoming: 'none' }))).toEqual([]);
    expect(waystoneIncoming(undefined)).toEqual([]);
  });

  it('reads a welcome grant only in its known shape', () => {
    const grant = {
      status: 'confirmed',
      amountSats: 10_000,
      address: 'a',
      txid: 'cc'.repeat(32),
      height: 104,
      confirmations: 1,
      reason: null,
    };
    expect(waystoneWelcomeGrant({ welcomeGrant: grant })).toBe(grant);
    for (const welcomeGrant of [
      null,
      undefined,
      'x',
      { ...grant, status: 'paid' },
      { ...grant, amountSats: '10000' },
    ]) {
      expect(waystoneWelcomeGrant({ welcomeGrant })).toBeUndefined();
    }
    expect(waystoneWelcomeGrant(undefined)).toBeUndefined();
  });

  it('links only https://waystone.info/ in the shared mode, and only a hash of 64 hexadecimal characters', () => {
    const hash = 'aB'.repeat(32);
    expect(waystoneExplorerLink(account(), 'tx', hash)).toBe(`https://waystone.info/tx/${hash}`);
    expect(waystoneExplorerLink(account(), 'block', hash)).toBe(`https://waystone.info/block/${hash}`);
    expect(waystoneExplorerLink(account({ mode: 'isolated' }), 'tx', hash)).toBeUndefined();
    expect(waystoneExplorerLink(account({ mode: undefined }), 'tx', hash)).toBeUndefined();
    expect(waystoneExplorerLink(account({ explorerUrl: 'http://127.0.0.1:3002/' }), 'tx', hash)).toBeUndefined();
    expect(waystoneExplorerLink(account({ explorerUrl: 'https://waystone.info/evil/' }), 'tx', hash)).toBeUndefined();
    expect(waystoneExplorerLink(undefined, 'tx', hash)).toBeUndefined();
    for (const bad of [null, undefined, '', 'ab', `${hash}/../x`, 'zz'.repeat(32)]) {
      expect(waystoneExplorerLink(account(), 'tx', bad)).toBeUndefined();
    }
  });

  it('takes only a P2MR test address as a destination', () => {
    expect(WAYSTONE_DESTINATION.test('bcrt1zqpzry9x8gf2tvdw0s3jn54khce6mua7l')).toBe(true);
    expect(WAYSTONE_DESTINATION.test('bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080')).toBe(false);
    expect(WAYSTONE_DESTINATION.test('bc1zqpzry9x8gf2tvdw0s3jn54khce6mua7l')).toBe(false);
  });
});
