// The adapter of the Waystone network of the main wallet (util/waystone-wallet.ts): where it opens the wallet's triple
// Waystone wallet of @dfx.swiss/wallet, what it hands the package, how it waits for and cancels the key generation, how
// it takes an answer of a wallet-api that does not offer this app's rules generation or whose node does not answer, and
// how it reads wallet-api's answers. The package's WaystoneTripleWallet is replaced by a stand-in with its contract (its
// own tests are the package's); the adapter takes it by its named export. No other Waystone class of the package exists
// in the stand-in, so any use of one fails here.
const mockMake = jest.fn();
jest.mock('@dfx.swiss/wallet', () => ({
  WaystoneTripleWallet: {
    open: (options: unknown, control: unknown) => mockMake(options, control),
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

import { type KeyRing } from '@dfx.swiss/wallet';
import {
  openWaystoneWallet,
  waystoneBalance,
  waystoneEnvironmentAllowed,
  waystoneEarlierPayment,
  waystoneExplorerLink,
  waystoneGrantRetired,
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
const CONFIG = {
  networks: {
    Bitcoin: true,
    BitcoinMutinynet: true,
    BitcoinTestnet4: true,
    BitcoinRegtest: true,
    Spark: true,
    Lightning: true,
    Ethereum: true,
    Waystone: true,
  },
  families: {},
  features: { waystoneRegtest: true },
} as unknown as WaystoneConfig;
const KEYS = { wiped: false } as unknown as KeyRing;
const PAYMENT: WaystoneConfirmable = {
  blockchain: 'BitcoinRegtest',
  version: 'waystone-triple/v2' as WaystoneConfirmable['version'],
  prepareId: 'prep-1',
  txid: 'ab'.repeat(32),
  from: 'bcrt1zown',
  destination: 'bcrt1zdest',
  amountSats: 2_000,
  feeSats: 1_000,
  changeSats: 7_000,
};

const ACCOUNT_ANSWER = { answer: 'account', rulesVersion: 3, node: { status: 'ok', height: 103 } };

function apiWith() {
  return {
    waystoneLiveAddress: jest.fn().mockResolvedValue({ answer: 'address', rulesVersion: 3 }),
    waystoneLiveAccount: jest.fn().mockResolvedValue(ACCOUNT_ANSWER),
    waystoneLivePrepare: jest.fn().mockResolvedValue({ answer: 'prepare', rulesVersion: 3 }),
    waystoneLiveSubmit: jest.fn().mockResolvedValue({ answer: 'submit', rulesVersion: 3 }),
    waystoneLiveFaucet: jest.fn(),
  };
}

type Options = {
  api: Record<string, (...args: unknown[]) => Promise<unknown>>;
  confirmPayment: (p: WaystoneConfirmable) => Promise<unknown>;
} & Record<string, unknown>;

type Control = { signal: AbortSignal };

function instanceWith(behaviour: Partial<Record<'address' | 'account' | 'send' | 'dispose', jest.Mock>> = {}) {
  return {
    version: 'waystone-triple/v2',
    keyType: 'secp256k1+secp521r1+shrincs',
    ownAddress: 'bcrt1zown',
    address: behaviour.address ?? jest.fn().mockResolvedValue({ address: 'bcrt1zown', welcomeGrant: null }),
    account: behaviour.account ?? jest.fn().mockResolvedValue({ address: 'bcrt1zown' }),
    send:
      behaviour.send ??
      jest.fn().mockResolvedValue({ paymentId: 'p', txid: 't', status: 'queued', confirmedTxid: 't' }),
    dispose: behaviour.dispose ?? jest.fn(),
  };
}

// The stand-in of WaystoneTripleWallet.open for the next opens: records its options and control, and resolves with a
// wallet of the given behaviour, or refuses as the package's key generation does.
function packageWith(
  behaviour: Partial<Record<'address' | 'account' | 'send' | 'dispose', jest.Mock>> = {},
  refuse?: unknown,
) {
  const made: Options[] = [];
  const controls: Control[] = [];
  mockMake.mockImplementation(async (options: Options, control: Control) => {
    made.push(options);
    controls.push(control);
    if (refuse) throw refuse;
    return instanceWith(behaviour);
  });
  return { made, controls };
}

// A key generation that runs until the test ends it.
function slowPackage() {
  let finish: (wallet: ReturnType<typeof instanceWith>) => void = () => undefined;
  let fail: (error: unknown) => void = () => undefined;
  const controls: Control[] = [];
  mockMake.mockImplementation(
    (_options: Options, control: Control) =>
      new Promise((resolve, reject) => {
        controls.push(control);
        finish = resolve;
        fail = reject;
      }),
  );
  return { controls, finish: (wallet = instanceWith()) => finish(wallet), fail: (error: unknown) => fail(error) };
}

function openWallet(confirm: jest.Mock = jest.fn(), api = apiWith()) {
  const opened = openWaystoneWallet({ api, config: CONFIG, keys: KEYS, confirm });
  if (opened.kind !== 'open') throw new Error('not open');
  return opened.wallet;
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
    [
      'without features',
      {
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: true,
          BitcoinTestnet4: true,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: true,
        },
        families: {},
      },
      false,
    ],
    ['with features null', { features: null }, false],
    ['not loaded', undefined, false],
    // The wallet's one switch reader counts only a switch wallet-api names itself.
    ['only inherited', { features: Object.create({ waystoneRegtest: true }) }, false],
  ])('reads the switch %s', (_case, config, on) => {
    expect(waystoneSwitchOn(config)).toBe(on);
  });

  it("opens the package's WaystoneTripleWallet once, at once, with a signal that ends with the session", () => {
    const { controls } = packageWith();
    expect(openWaystoneWallet({ api: apiWith(), config: CONFIG, keys: KEYS, confirm: jest.fn() }).kind).toBe('open');
    expect(mockMake).toHaveBeenCalledTimes(1);
    expect(controls[0].signal).toBeInstanceOf(AbortSignal);
    expect(controls[0].signal.aborted).toBe(false);
  });
});

describe('openWaystoneWallet', () => {
  const confirm = jest.fn();

  it.each([
    ['environment', () => mockEnv.mockReturnValue('stg'), {}],
    ['switch-off', () => undefined, { config: { features: {} } as unknown as WaystoneConfig }],
    // The function on, but wallet-api does not offer the network Waystone (`networks`), or names no networks at all.
    [
      'switch-off',
      () => undefined,
      { config: { features: { waystoneRegtest: true }, networks: { Waystone: false } } as unknown as WaystoneConfig },
    ],
    ['switch-off', () => undefined, { config: { features: { waystoneRegtest: true } } as unknown as WaystoneConfig }],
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
    ['waystone-triple-unavailable', 'waystone-triple-unavailable'],
    ['waystone-regtest-unavailable', 'waystone-regtest-unavailable'],
    ['waystone-feature-disabled', 'waystone-feature-disabled'],
    ['waystone-triple-locked', 'waystone-triple-locked'],
    ['waystone-triple-key-type', 'waystone-triple-key-type'],
    ['something else', 'failed'],
  ])(
    'answers the calls with the refusal %s of the key generation as %s, each later call trying again',
    async (thrown, code) => {
      packageWith({}, refusal(thrown));
      const wallet = openWallet(confirm);
      // The first call waits for the generation the open started.
      await expect(wallet.account()).resolves.toEqual({ kind: 'error', code });
      expect(mockMake).toHaveBeenCalledTimes(1);
      await expect(wallet.address()).resolves.toEqual({ kind: 'error', code });
      await expect(wallet.send({ destination: 'bcrt1zdest', amountSats: 2000 })).resolves.toEqual({
        kind: 'error',
        code,
      });
      expect(mockMake).toHaveBeenCalledTimes(3);
    },
  );

  it('uses the wallet of a generation that succeeded after a refused one, and makes no further keys', async () => {
    const inner = instanceWith();
    mockMake.mockRejectedValueOnce(refusal('waystone-node-unavailable')).mockResolvedValue(inner);
    const wallet = openWallet(confirm);
    await expect(wallet.account()).resolves.toEqual({ kind: 'error', code: 'waystone-node-unavailable' });
    await expect(wallet.account()).resolves.toEqual({ kind: 'ok', value: { address: 'bcrt1zown' } });
    await expect(wallet.address()).resolves.toEqual({
      kind: 'ok',
      value: { address: 'bcrt1zown', welcomeGrant: null },
    });
    expect(mockMake).toHaveBeenCalledTimes(2);
  });

  it('lets every call wait for the key generation, and makes the keys only once', async () => {
    const slow = slowPackage();
    const wallet = openWallet(confirm);
    const account = wallet.account();
    const address = wallet.address();
    const inner = instanceWith();
    slow.finish(inner);
    await expect(account).resolves.toEqual({ kind: 'ok', value: { address: 'bcrt1zown' } });
    await expect(address).resolves.toEqual({ kind: 'ok', value: { address: 'bcrt1zown', welcomeGrant: null } });
    await expect(wallet.account()).resolves.toEqual({ kind: 'ok', value: { address: 'bcrt1zown' } });
    expect(mockMake).toHaveBeenCalledTimes(1);
    expect(inner.account).toHaveBeenCalledTimes(2);
  });

  it('cancels a running key generation when the session ends, and drops a wallet it still answers', async () => {
    const slow = slowPackage();
    const wallet = openWallet(confirm);
    const account = wallet.account();
    wallet.dispose();
    expect(slow.controls[0].signal.aborted).toBe(true);
    const late = instanceWith();
    slow.finish(late);
    await expect(account).resolves.toEqual({ kind: 'error', code: 'waystone-triple-locked' });
    // The late wallet is disposed at once and never asked for anything.
    expect(late.dispose).toHaveBeenCalledTimes(1);
    expect(late.account).not.toHaveBeenCalled();
    // A second dispose changes nothing.
    wallet.dispose();
    expect(late.dispose).toHaveBeenCalledTimes(1);
  });

  it('answers a key generation that ends in its abort, and every call after the end, as locked', async () => {
    const slow = slowPackage();
    const wallet = openWallet(confirm);
    const pending = wallet.address();
    wallet.dispose();
    // The package's answer to the abort: its own code, read as the end of the session.
    slow.fail(refusal('waystone-triple-aborted'));
    await expect(pending).resolves.toEqual({ kind: 'error', code: 'waystone-triple-locked' });
    await expect(wallet.account()).resolves.toEqual({ kind: 'error', code: 'waystone-triple-locked' });
  });

  it('disposes an opened wallet with the session, and asks it for nothing afterwards', async () => {
    const dispose = jest.fn();
    const account = jest.fn().mockResolvedValue({ address: 'bcrt1zown' });
    packageWith({ dispose, account });
    const wallet = openWallet(confirm);
    await expect(wallet.account()).resolves.toEqual({ kind: 'ok', value: { address: 'bcrt1zown' } });
    wallet.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
    await expect(wallet.account()).resolves.toEqual({ kind: 'error', code: 'waystone-triple-locked' });
    expect(account).toHaveBeenCalledTimes(1);
  });

  it('hands the package only the four calls of the session, the key ring, DEV with its regtest list, the config and the confirmation', async () => {
    const api = apiWith();
    const { made } = packageWith();
    const opened = openWaystoneWallet({ api, config: CONFIG, keys: KEYS, confirm });
    expect(opened.kind).toBe('open');
    const options = made[0];
    // Only these options: no key type, version or other choice of identity. `regtestEnvs` names DEV as Waystone's
    // regtest environment (DFXswiss/packages#393 admits regtest only on LOC by default); it chooses no identity.
    expect(Object.keys(options).sort()).toEqual(['api', 'config', 'confirmPayment', 'env', 'keys', 'regtestEnvs']);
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
    await options.api.waystoneLivePrepare({ destination: 'bcrt1zdest', amountSats: 2_000 });
    expect(api.waystoneLivePrepare).toHaveBeenCalledWith({ destination: 'bcrt1zdest', amountSats: 2_000 });
    expect(api.waystoneLivePrepare.mock.instances[0]).toBe(api);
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
      .mockRejectedValueOnce(refusal('waystone-triple-confirmation-refused'))
      .mockRejectedValueOnce(new Error('unknown'))
      .mockRejectedValueOnce('not an object')
      .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'waystone-live-utxo-locked', cause: 'text' }))
      .mockResolvedValue({ paymentId: 'p', txid: 't', status: 'queued', confirmedTxid: 't' });
    const dispose = jest.fn(() => {
      throw new Error('gone');
    });
    packageWith({ send, dispose });
    const wallet = openWallet(confirm);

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
      code: 'waystone-triple-confirmation-refused',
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
    const locked = openWallet(confirm);
    await expect(locked.address()).resolves.toEqual({ kind: 'error', code: 'waystone-stable-address-locked' });
    await expect(locked.address()).resolves.toEqual({ kind: 'error', code: 'waystone-request-failed' });

    // Refusals whose cause says more than the package's code: a stale prepare, and a key wallet-api refuses. A cause
    // code that is no string, or an inherited name, maps to nothing.
    const send409 = jest
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('x'), {
          code: 'waystone-live-prepare-expired',
          cause: { code: 'WaystonePrepareStale' },
        }),
      )
      .mockRejectedValueOnce(
        Object.assign(new Error('x'), { code: 'waystone-request-failed', cause: { code: 'WaystoneKeyTypeRetired' } }),
      )
      .mockRejectedValueOnce(
        Object.assign(new Error('x'), {
          code: 'waystone-request-failed',
          cause: { code: 'WaystoneStableAddressRequired' },
        }),
      )
      .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'waystone-request-failed', cause: { code: 409 } }))
      .mockRejectedValueOnce(
        Object.assign(new Error('x'), { code: 'waystone-request-failed', cause: { code: 'toString' } }),
      );
    packageWith({ send: send409 });
    const hardCut = openWallet(confirm);
    await expect(hardCut.send(request)).resolves.toEqual({ kind: 'error', code: 'waystone-prepare-stale' });
    await expect(hardCut.send(request)).resolves.toEqual({ kind: 'error', code: 'waystone-key-refused' });
    await expect(hardCut.send(request)).resolves.toEqual({ kind: 'error', code: 'waystone-key-refused' });
    await expect(hardCut.send(request)).resolves.toEqual({ kind: 'error', code: 'waystone-request-failed' });
    await expect(hardCut.send(request)).resolves.toEqual({ kind: 'error', code: 'waystone-request-failed' });

    // Leaving never throws, also where the package's dispose does.
    expect(() => wallet.dispose()).not.toThrow();
    expect(dispose).toHaveBeenCalled();
  });
});

// wallet-api of the rules generation 3 names it in its answers; one that is not there yet names nothing or an earlier
// one, which means that Waystone is not available. The stand-in calls wallet-api as the package does: a refusal of a call
// is the `cause` of its own error `waystone-request-failed`.
describe("wallet-api's rules generation", () => {
  const EARLIER: [string, unknown][] = [
    ['no generation', {}],
    ['the earlier generation', { rulesVersion: 2 }],
    ['a later generation', { rulesVersion: 4 }],
    ['the generation as text', { rulesVersion: '3' }],
    ['no answer body', undefined],
    ['an answer that is no object', 'account'],
  ];
  const request = { destination: 'bcrt1zdest', amountSats: 2000 };

  function callingPackage() {
    mockMake.mockImplementation(async ({ api }: Options) => {
      const call = async (run: () => Promise<unknown>) => {
        try {
          return await run();
        } catch (cause) {
          throw Object.assign(new Error('waystone-request-failed'), { code: 'waystone-request-failed', cause });
        }
      };
      return instanceWith({
        account: jest.fn(() => call(() => api.waystoneLiveAccount())),
        address: jest.fn(() => call(() => api.waystoneLiveAddress({ stableAddress: true }))),
        send: jest.fn(async () => {
          await call(() => api.waystoneLivePrepare(request));
          return call(() => api.waystoneLiveSubmit({ prepareId: 'prep-1' }));
        }),
      });
    });
  }

  it.each(EARLIER)(
    'answers every call as not available where wallet-api names %s, and submits nothing',
    async (_c, answer) => {
      callingPackage();
      const api = apiWith();
      api.waystoneLiveAccount.mockResolvedValue(answer);
      api.waystoneLiveAddress.mockResolvedValue(answer);
      api.waystoneLivePrepare.mockResolvedValue(answer);
      const wallet = openWallet(jest.fn(), api);
      const missing = { kind: 'error', code: 'waystone-generation-unavailable' };
      await expect(wallet.account()).resolves.toEqual(missing);
      await expect(wallet.address()).resolves.toEqual(missing);
      await expect(wallet.send(request)).resolves.toEqual(missing);
      expect(api.waystoneLiveSubmit).not.toHaveBeenCalled();
    },
  );

  it('hands on the answers of wallet-api of this generation unchanged', async () => {
    callingPackage();
    const wallet = openWallet();
    await expect(wallet.account()).resolves.toEqual({ kind: 'ok', value: ACCOUNT_ANSWER });
    await expect(wallet.address()).resolves.toEqual({ kind: 'ok', value: { answer: 'address', rulesVersion: 3 } });
    await expect(wallet.send(request)).resolves.toEqual({ kind: 'ok', value: { answer: 'submit', rulesVersion: 3 } });
  });

  it('keeps the answer to a submitted payment, whatever generation it names', async () => {
    callingPackage();
    const api = apiWith();
    api.waystoneLiveSubmit.mockResolvedValue({ answer: 'submit' });
    await expect(openWallet(jest.fn(), api).send(request)).resolves.toEqual({
      kind: 'ok',
      value: { answer: 'submit' },
    });
  });

  it("names wallet-api's status of a refusal whose code does not say whether the call can succeed later", async () => {
    callingPackage();
    const api = apiWith();
    api.waystoneLiveAccount.mockRejectedValue(
      Object.assign(new Error('x'), { code: 'SomethingElse', statusCode: 403 }),
    );
    await expect(openWallet(jest.fn(), api).account()).resolves.toEqual({
      kind: 'error',
      code: 'waystone-request-failed',
      statusCode: 403,
    });
  });

  it("keeps wallet-api's own refusal of a call", async () => {
    callingPackage();
    const api = apiWith();
    const answer = { statusCode: 409, code: 'SomethingElse', retryAfter: 5 };
    api.waystoneLiveAccount.mockRejectedValue(Object.assign(new Error('x'), answer));
    await expect(openWallet(jest.fn(), api).account()).resolves.toEqual({
      kind: 'error',
      code: 'waystone-request-failed',
      statusCode: 409,
      retryAfter: 5,
    });
  });
});

// The payment may have been sent: no cause may turn that into a refusal, whose sentence says that nothing was.
describe('a payment whose outcome is open', () => {
  it.each([
    ['no cause', undefined],
    ['a stale prepare', { code: 'WaystonePrepareStale' }],
    ['a node that does not answer', { code: 'WaystoneNodeUnavailable' }],
    ['a refused key', { code: 'WaystoneKeyTypeRetired' }],
    ['an unknown code', { code: 'PrepareUsed' }],
    ['a network failure', new TypeError('Failed to fetch')],
  ])('stays open with %s as its cause', async (_case, cause) => {
    const send = jest
      .fn()
      .mockRejectedValue(Object.assign(new Error('x'), { code: 'waystone-live-submit-unknown', cause }));
    packageWith({ send });
    await expect(openWallet().send({ destination: 'bcrt1zdest', amountSats: 2000 })).resolves.toEqual({
      kind: 'error',
      code: 'waystone-live-submit-unknown',
    });
  });
});

// wallet-api's node must answer for a payment to be signed. The stand-in sends as the package does: prepare, the account,
// the confirmation, then the submit; a rejected confirmation is the `cause` of its own error.
describe('a node that does not answer', () => {
  const DOWN = { ...ACCOUNT_ANSWER, node: { status: 'unavailable', height: null } };
  const request = { destination: 'bcrt1zdest', amountSats: 2000 };
  const nodeDown = { kind: 'error', code: 'waystone-node-unavailable' };

  function sendingPackage(readsAccount = true) {
    mockMake.mockImplementation(async ({ api, confirmPayment }: Options) =>
      instanceWith({
        account: jest.fn(() => api.waystoneLiveAccount()),
        send: jest.fn(async () => {
          await api.waystoneLivePrepare(request);
          if (readsAccount) await api.waystoneLiveAccount();
          await confirmPayment(PAYMENT).catch((cause) => {
            throw Object.assign(new Error('refused'), { code: 'waystone-triple-confirmation-refused', cause });
          });
          return api.waystoneLiveSubmit({ prepareId: 'prep-1' });
        }),
      }),
    );
  }

  it.each([
    ['unavailable', DOWN],
    ['an unknown state', { ...ACCOUNT_ANSWER, node: { status: 'syncing', height: 1 } }],
    ['no node at all', { answer: 'account', rulesVersion: 3 }],
  ])('asks for no confirmation and submits nothing while wallet-api names %s', async (_case, answer) => {
    sendingPackage();
    const api = apiWith();
    api.waystoneLiveAccount.mockResolvedValue(answer);
    const confirm = jest.fn();
    const wallet = openWallet(confirm, api);
    await expect(wallet.send(request)).resolves.toEqual(nodeDown);
    expect(confirm).not.toHaveBeenCalled();
    expect(api.waystoneLiveSubmit).not.toHaveBeenCalled();
    // The account itself still reads: its page says that the network cannot be reached.
    await expect(wallet.account()).resolves.toEqual({ kind: 'ok', value: answer });
  });

  it('signs nothing without an account answer that shows the node', async () => {
    sendingPackage(false);
    const confirm = jest.fn();
    await expect(openWallet(confirm).send(request)).resolves.toEqual(nodeDown);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('signs nothing when the node went away while the user confirmed', async () => {
    sendingPackage();
    const api = apiWith();
    const confirm = jest.fn(async () => {
      api.waystoneLiveAccount.mockResolvedValue(DOWN);
      await wallet.account();
      return { signature: 'sig' };
    });
    const wallet = openWallet(confirm, api);
    await expect(wallet.send(request)).resolves.toEqual(nodeDown);
    expect(confirm).toHaveBeenCalledWith(PAYMENT);
    expect(api.waystoneLiveSubmit).not.toHaveBeenCalled();
  });

  it.each([
    ["wallet-api's 503", Object.assign(new Error('x'), { statusCode: 503, code: 'WaystoneNodeUnavailable' })],
    ['a network failure', new TypeError('Failed to fetch')],
  ])('signs nothing when the account read ends in %s while the user confirmed', async (_case, failure) => {
    sendingPackage();
    const api = apiWith();
    const confirm = jest.fn(async () => {
      api.waystoneLiveAccount.mockRejectedValue(failure);
      expect(await wallet.account()).toMatchObject({ kind: 'error' });
      return { signature: 'sig' };
    });
    const wallet = openWallet(confirm, api);
    await expect(wallet.send(request)).resolves.toEqual(nodeDown);
    expect(confirm).toHaveBeenCalledWith(PAYMENT);
    expect(api.waystoneLiveSubmit).not.toHaveBeenCalled();
  });

  it('reads the account itself after the confirmation, so a change no other read has seen yet stops the payment', async () => {
    sendingPackage();
    const api = apiWith();
    // The node goes away while the user confirms: its event still waits for the read of the page.
    const confirm = jest.fn(async () => {
      api.waystoneLiveAccount.mockResolvedValue(DOWN);
      return { signature: 'sig' };
    });
    await expect(openWallet(confirm, api).send(request)).resolves.toEqual(nodeDown);
    expect(confirm).toHaveBeenCalledWith(PAYMENT);
    expect(api.waystoneLiveAccount).toHaveBeenCalledTimes(2);
    expect(api.waystoneLiveSubmit).not.toHaveBeenCalled();
  });

  it.each([
    ['sends once it shows the node', true],
    ['signs nothing once it fails', false],
  ])('waits for an account read still under way after the confirmation: %s', async (_case, answers) => {
    sendingPackage();
    const api = apiWith();
    let settle!: () => void;
    const confirm = jest.fn(async () => {
      api.waystoneLiveAccount.mockReturnValue(
        new Promise((resolve, reject) => {
          settle = () => (answers ? resolve(ACCOUNT_ANSWER) : reject(new TypeError('Failed to fetch')));
        }),
      );
      void wallet.account();
      return { signature: 'sig' };
    });
    const wallet = openWallet(confirm, api);
    const sent = wallet.send(request);
    for (let step = 0; step < 50; step += 1) await Promise.resolve();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(api.waystoneLiveSubmit).not.toHaveBeenCalled();
    settle();
    await expect(sent).resolves.toEqual(
      answers ? { kind: 'ok', value: { answer: 'submit', rulesVersion: 3 } } : nodeDown,
    );
    expect(api.waystoneLiveSubmit).toHaveBeenCalledTimes(answers ? 1 : 0);
  });

  it.each([
    ['shows it once the read names the node', true],
    ['shows none once the read fails', false],
  ])('waits for an account read still under way before the review: %s', async (_case, answers) => {
    // The package's own read is over; another one (an event, the window's focus) runs when it asks for the confirmation.
    const api = apiWith();
    let settle!: () => void;
    mockMake.mockImplementation(async ({ api: calls, confirmPayment }: Options) =>
      instanceWith({
        account: jest.fn(() => calls.waystoneLiveAccount()),
        send: jest.fn(async () => {
          await calls.waystoneLivePrepare(request);
          await calls.waystoneLiveAccount();
          api.waystoneLiveAccount.mockReturnValue(
            new Promise((resolve, reject) => {
              settle = () => (answers ? resolve(ACCOUNT_ANSWER) : reject(new TypeError('Failed to fetch')));
            }),
          );
          void wallet.account();
          await confirmPayment(PAYMENT).catch((cause) => {
            throw Object.assign(new Error('refused'), { code: 'waystone-triple-confirmation-refused', cause });
          });
          return calls.waystoneLiveSubmit({ prepareId: 'prep-1' });
        }),
      }),
    );
    const confirm = jest.fn().mockResolvedValue({ signature: 'sig' });
    const wallet = openWallet(confirm, api);
    const sent = wallet.send(request);
    for (let step = 0; step < 50; step += 1) await Promise.resolve();
    expect(settle).toBeDefined();
    expect(confirm).not.toHaveBeenCalled();
    settle();
    await expect(sent).resolves.toEqual(
      answers ? { kind: 'ok', value: { answer: 'submit', rulesVersion: 3 } } : nodeDown,
    );
    expect(confirm).toHaveBeenCalledTimes(answers ? 1 : 0);
    expect(api.waystoneLiveSubmit).toHaveBeenCalledTimes(answers ? 1 : 0);
  });

  it.each([
    ['sends where the newer one shows the node', DOWN, ACCOUNT_ANSWER],
    ['signs nothing where the newer one does not', ACCOUNT_ANSWER, DOWN],
  ])('goes by the read that started while it waited for another: %s', async (_case, first, newer) => {
    sendingPackage();
    const api = apiWith();
    const settle: (() => void)[] = [];
    const reads = (answer: unknown) => {
      api.waystoneLiveAccount.mockReturnValue(new Promise((resolve) => settle.push(() => resolve(answer))));
      void wallet.account();
    };
    const turns = async () => {
      for (let step = 0; step < 50; step += 1) await Promise.resolve();
    };
    const confirm = jest.fn(async () => {
      reads(first);
      return { signature: 'sig' };
    });
    const wallet = openWallet(confirm, api);
    let ended = false;
    const sent = wallet.send(request).finally(() => {
      ended = true;
    });
    await turns();
    // The check waits for the first read; the second one starts, and the first one ends.
    reads(newer);
    await turns();
    settle[0]();
    await turns();
    expect(ended).toBe(false);
    expect(api.waystoneLiveSubmit).not.toHaveBeenCalled();
    settle[1]();
    await expect(sent).resolves.toEqual(
      newer === DOWN ? nodeDown : { kind: 'ok', value: { answer: 'submit', rulesVersion: 3 } },
    );
    expect(api.waystoneLiveSubmit).toHaveBeenCalledTimes(newer === DOWN ? 0 : 1);
  });

  it('sends once the node answers again', async () => {
    sendingPackage();
    const api = apiWith();
    api.waystoneLiveAccount.mockResolvedValueOnce(DOWN);
    const confirm = jest.fn().mockResolvedValue({ signature: 'sig' });
    const wallet = openWallet(confirm, api);
    await expect(wallet.send(request)).resolves.toEqual(nodeDown);
    await expect(wallet.send(request)).resolves.toEqual({ kind: 'ok', value: { answer: 'submit', rulesVersion: 3 } });
    expect(confirm).toHaveBeenCalledTimes(1);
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

  it('reads a grant as retired only where wallet-api names it so with exactly true', () => {
    const grant = { status: 'confirmed', amountSats: 10_000, address: 'a', txid: null, height: 1, confirmations: 1 };
    const read = (patch: Record<string, unknown>) =>
      waystoneGrantRetired({ ...grant, ...patch } as unknown as Parameters<typeof waystoneGrantRetired>[0]);
    expect(read({ retired: true })).toBe(true);
    for (const retired of [false, 'true', 1, null, undefined]) expect(read({ retired })).toBe(false);
    expect(read({})).toBe(false);
  });

  it('reads a payment as one of an earlier generation where its entry names another one, not without the field', () => {
    const read = (patch: Record<string, unknown>) =>
      waystoneEarlierPayment({ id: 'p', ...patch } as unknown as Parameters<typeof waystoneEarlierPayment>[0]);
    expect(read({ rulesVersion: 2 })).toBe(true);
    expect(read({ rulesVersion: null })).toBe(true);
    expect(read({ rulesVersion: 3 })).toBe(false);
    expect(read({})).toBe(false);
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
