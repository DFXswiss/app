// The adapter of the Waystone regtest experiment: the package export and the wallet-api calls present or absent, the
// production refusal, the error codes, and the route that answers 404 like an unknown path.
const mockEnv = { page: 'loc', build: 'loc' };
const mockLoadWalletFeatures = jest.fn();
const mockFeatureEnabled = jest.fn();

// The wallet package as one ES module object the cases change: the adapter reads its exports by name at run time.
jest.mock('@dfx.swiss/wallet', () => ({ __esModule: true }));
jest.mock('../components/home/wallet/passkey-host', () => ({ walletEnvForHost: () => mockEnv.page }));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  loadWalletFeatures: () => mockLoadWalletFeatures(),
  isLoadedWalletFeatureEnabled: (name: string) => mockFeatureEnabled(name),
}));
jest.mock('../config/feature-flags', () => ({
  get FEATURE_ENVIRONMENT() {
    return mockEnv.build;
  },
}));

import {
  runWaystoneDemo,
  runWaystoneExperiment,
  WAYSTONE_DEMO_ERROR_CODES,
  WAYSTONE_DEMO_KNOWN_KEY_TYPES,
  WAYSTONE_ERROR_CODES,
  WAYSTONE_FEATURE,
  waystoneApiAvailable,
  waystoneAvailable,
  waystoneDemoAssumptions,
  waystoneDemoAvailable,
  waystoneDemoKeyTypes,
  waystoneExperimentAvailable,
  waystoneLiveApiAvailable,
  waystoneLiveAvailable,
  openWaystoneLiveWallet,
  WAYSTONE_LIVE_ERROR_CODES,
  waystoneRoute,
  type WaystoneApi,
  type WaystoneLiveApi,
  type WaystoneLiveSession,
} from '../util/waystone-experiment';

const mockWallet = jest.requireMock('@dfx.swiss/wallet') as Record<string, unknown>;

// The package's offline demo: synchronous, no request; it answers per key type and throws the package's errors.
const mockDemo = jest.fn();
const ASSUMPTIONS = ['Assumed leaf version.', 'Assumed signature encoding.'];
// wallet-api's config the screen loaded; the package's demo checks the switch in it itself.
const CONFIG = { families: {}, features: { waystoneRegtest: true } };

const REPORT = { network: 'regtest', address: 'bcrt1z', broadcast: false };

// A stand-in for the package's class: it records what it was built with and runs the given behaviour.
const constructed: { api: WaystoneApi; env: string }[] = [];
let mockRunBehaviour: () => Promise<unknown> = () => Promise.resolve(REPORT);
class FakeExperiment {
  constructor(options: { api: WaystoneApi; env: string }) {
    constructed.push(options);
  }

  run(): Promise<unknown> {
    return mockRunBehaviour();
  }
}

function walletApi() {
  return {
    waystoneRegtestPrepare: jest.fn(function (this: unknown, request: unknown) {
      return Promise.resolve({ self: this, request });
    }),
    waystoneRegtestVerify: jest.fn(function (this: unknown, request: unknown) {
      return Promise.resolve({ self: this, request });
    }),
    getConfig: jest.fn(),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  constructed.length = 0;
  mockWallet.WaystoneRegtestExperiment = FakeExperiment;
  mockWallet.runWaystoneOfflineDemo = mockDemo;
  mockWallet.WAYSTONE_DEMO_ASSUMPTIONS = ASSUMPTIONS;
  delete mockWallet.WAYSTONE_DEMO_KEY_TYPES;
  // The live wallet is set by its own cases; the pinned package has none.
  delete mockWallet.WaystoneLiveWallet;
  mockDemo.mockImplementation(({ keyType }: { keyType: string }) => ({ label: 'experimental-offline-demo', keyType }));
  mockEnv.page = 'loc';
  mockEnv.build = 'loc';
  mockRunBehaviour = () => Promise.resolve(REPORT);
  mockLoadWalletFeatures.mockResolvedValue(undefined);
  mockFeatureEnabled.mockReturnValue(true);
});

describe('waystoneExperimentAvailable', () => {
  it('is available where the package exports the experiment and neither page nor build is production', () => {
    expect(waystoneExperimentAvailable()).toBe(true);
  });

  it('is unavailable without the export, as with the pinned package', () => {
    delete mockWallet.WaystoneRegtestExperiment;
    expect(waystoneExperimentAvailable()).toBe(false);
  });

  it('is unavailable when the export is no class', () => {
    mockWallet.WaystoneRegtestExperiment = 'WaystoneRegtestExperiment';
    expect(waystoneExperimentAvailable()).toBe(false);
  });

  it('is unavailable on a production page and in a production build', () => {
    mockEnv.page = 'prd';
    expect(waystoneExperimentAvailable()).toBe(false);
    mockEnv.page = 'stg';
    mockEnv.build = 'prd';
    expect(waystoneExperimentAvailable()).toBe(false);
  });
});

describe('waystoneApiAvailable', () => {
  it('needs both calls of the experiment', () => {
    expect(waystoneApiAvailable(walletApi())).toBe(true);
    expect(waystoneApiAvailable({ ...walletApi(), waystoneRegtestVerify: undefined })).toBe(false);
    expect(waystoneApiAvailable({ ...walletApi(), waystoneRegtestPrepare: 'prepare' })).toBe(false);
    expect(waystoneApiAvailable({ getConfig: jest.fn() })).toBe(false);
    expect(waystoneApiAvailable(undefined)).toBe(false);
    expect(waystoneApiAvailable(null)).toBe(false);
    expect(waystoneApiAvailable('api')).toBe(false);
  });
});

describe('runWaystoneExperiment', () => {
  it("runs the package's experiment with only the two calls of the session and the page's environment", async () => {
    const api = walletApi();

    await expect(runWaystoneExperiment(api)).resolves.toEqual({ kind: 'report', report: REPORT });

    expect(constructed).toHaveLength(1);
    expect(constructed[0].env).toBe('loc');
    expect(Object.keys(constructed[0].api).sort()).toEqual(['waystoneRegtestPrepare', 'waystoneRegtestVerify']);
    // Each call reaches the session's client, on that client.
    await expect(constructed[0].api.waystoneRegtestPrepare({ a: 1 })).resolves.toEqual({
      self: api,
      request: { a: 1 },
    });
    await expect(constructed[0].api.waystoneRegtestVerify({ b: 2 })).resolves.toEqual({ self: api, request: { b: 2 } });
    expect(api.getConfig).not.toHaveBeenCalled();
  });

  it.each(WAYSTONE_ERROR_CODES)('answers the package error %s with its code', async (code) => {
    mockRunBehaviour = () => Promise.reject(Object.assign(new Error(code), { code }));

    await expect(runWaystoneExperiment(walletApi())).resolves.toEqual({ kind: 'error', code });
  });

  it.each([
    ['an error with another code', Object.assign(new Error('x'), { code: 'seed-missing' })],
    ['an error without a code', new Error('boom')],
    ['a thrown text', 'boom'],
    ['a thrown null', null],
  ])('answers %s as failed', async (_case, error) => {
    mockRunBehaviour = () => Promise.reject(error);

    await expect(runWaystoneExperiment(walletApi())).resolves.toEqual({ kind: 'error', code: 'failed' });
  });

  it.each([
    ['the package lacks the experiment', () => delete mockWallet.WaystoneRegtestExperiment, walletApi()],
    ['the client lacks the calls', () => undefined, { getConfig: jest.fn() }],
    ['the page is production', () => (mockEnv.page = 'prd'), walletApi()],
    ['the build is production', () => (mockEnv.build = 'prd'), walletApi()],
  ])('answers unavailable in this app version and sends nothing when %s', async (_case, arrange, api) => {
    arrange();

    await expect(runWaystoneExperiment(api)).resolves.toEqual({ kind: 'error', code: 'unavailable-in-app' });
    expect(constructed).toHaveLength(0);
    for (const call of Object.values(api)) expect(call).not.toHaveBeenCalled();
  });
});

describe('waystoneRoute', () => {
  async function routeStatus(): Promise<number | null> {
    try {
      return await waystoneRoute();
    } catch (error) {
      expect(error).toBeInstanceOf(Response);
      return (error as Response).status;
    }
  }

  it("lets the route through while wallet-api's switch reads on", async () => {
    await expect(routeStatus()).resolves.toBeNull();
    expect(mockLoadWalletFeatures).toHaveBeenCalledTimes(1);
    expect(mockFeatureEnabled).toHaveBeenCalledWith(WAYSTONE_FEATURE);
    expect(WAYSTONE_FEATURE).toBe('waystoneRegtest');
  });

  it('answers 404 while the switch reads off, also when it is absent or the config could not be loaded', async () => {
    mockFeatureEnabled.mockReturnValue(false);

    await expect(routeStatus()).resolves.toBe(404);
    expect(mockLoadWalletFeatures).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['only the experiment', () => delete mockWallet.runWaystoneOfflineDemo],
    ['only the offline demo', () => delete mockWallet.WaystoneRegtestExperiment],
  ])('lets the route through while the switch reads on and the package has %s', async (_case, arrange) => {
    arrange();

    await expect(routeStatus()).resolves.toBeNull();
  });

  it.each([
    [
      'the package lacks the experiment and the demo, as the pinned version',
      () => {
        delete mockWallet.WaystoneRegtestExperiment;
        delete mockWallet.runWaystoneOfflineDemo;
      },
    ],
    ['the page is production', () => (mockEnv.page = 'prd')],
    ['the build is production', () => (mockEnv.build = 'prd')],
  ])('answers 404 without loading the config when %s', async (_case, arrange) => {
    arrange();

    await expect(routeStatus()).resolves.toBe(404);
    expect(mockLoadWalletFeatures).not.toHaveBeenCalled();
  });
});

describe('waystoneAvailable', () => {
  it('offers the page where the package has the experiment or the demo, never in production', () => {
    expect(waystoneAvailable()).toBe(true);
    delete mockWallet.WaystoneRegtestExperiment;
    expect(waystoneAvailable()).toBe(true);
    mockEnv.page = 'prd';
    expect(waystoneAvailable()).toBe(false);
    mockEnv.page = 'loc';
    delete mockWallet.runWaystoneOfflineDemo;
    expect(waystoneAvailable()).toBe(false);
  });
});

describe('experimental offline demo', () => {
  it('is available where the package exports it and neither page nor build is production', () => {
    expect(waystoneDemoAvailable()).toBe(true);
    mockEnv.page = 'prd';
    expect(waystoneDemoAvailable()).toBe(false);
    mockEnv.page = 'loc';
    mockEnv.build = 'prd';
    expect(waystoneDemoAvailable()).toBe(false);
  });

  it.each([
    ['missing', undefined],
    ['no function', 'runWaystoneOfflineDemo'],
  ])('is unavailable when the export is %s', (_case, value) => {
    mockWallet.runWaystoneOfflineDemo = value;
    expect(waystoneDemoAvailable()).toBe(false);
  });

  it("states the package's assumptions, and none where it has none or no list", () => {
    expect(waystoneDemoAssumptions()).toEqual(ASSUMPTIONS);
    mockWallet.WAYSTONE_DEMO_ASSUMPTIONS = ['One assumption.', 7];
    expect(waystoneDemoAssumptions()).toEqual(['One assumption.']);
    mockWallet.WAYSTONE_DEMO_ASSUMPTIONS = 'One assumption.';
    expect(waystoneDemoAssumptions()).toEqual([]);
    delete mockWallet.WAYSTONE_DEMO_ASSUMPTIONS;
    expect(waystoneDemoAssumptions()).toEqual([]);
  });

  it.each(WAYSTONE_DEMO_KNOWN_KEY_TYPES)(
    "runs the package's demo for the key type %s on this page's environment",
    (keyType) => {
      expect(runWaystoneDemo(keyType, CONFIG)).toEqual({
        kind: 'report',
        report: { label: 'experimental-offline-demo', keyType },
      });
      expect(mockDemo).toHaveBeenCalledWith({ env: 'loc', keyType, config: CONFIG });
      // No request: the demo gets no wallet-api client and no call.
      expect(Object.keys(mockDemo.mock.calls[0][0]).sort()).toEqual(['config', 'env', 'keyType']);
    },
  );

  it("offers the keys of the package's record WAYSTONE_DEMO_KEY_TYPES as the key types, in its order", () => {
    mockWallet.WAYSTONE_DEMO_KEY_TYPES = {
      'secp256k1+secp521r1': { publicKeyBytes: 100 },
      secp521r1: { publicKeyBytes: 67 },
    };
    expect(waystoneDemoKeyTypes()).toEqual(['secp256k1+secp521r1', 'secp521r1']);
  });

  it.each([
    ['missing', undefined],
    ['empty', {}],
    ['a list', ['secp521r1']],
    ['no object', 'secp521r1'],
    ['null', null],
  ])('falls back to the two key types of the contract when the record is %s', (_case, value) => {
    mockWallet.WAYSTONE_DEMO_KEY_TYPES = value;
    expect(waystoneDemoKeyTypes()).toEqual(['secp521r1', 'secp256k1+secp521r1']);
    expect(WAYSTONE_DEMO_KNOWN_KEY_TYPES).toEqual(['secp521r1', 'secp256k1+secp521r1']);
  });

  it.each(WAYSTONE_DEMO_ERROR_CODES)('answers the package error %s with its code', (code) => {
    mockDemo.mockImplementation(() => {
      throw Object.assign(new Error(code), { code });
    });

    expect(runWaystoneDemo('secp521r1', CONFIG)).toEqual({ kind: 'error', code });
  });

  it.each([
    ['an error of the experiment', Object.assign(new Error('x'), { code: 'waystone-request-failed' })],
    ['an error without a code', new Error('boom')],
    ['a thrown null', null],
  ])('answers %s as failed', (_case, error) => {
    mockDemo.mockImplementation(() => {
      throw error;
    });

    expect(runWaystoneDemo('secp521r1', CONFIG)).toEqual({ kind: 'error', code: 'failed' });
  });

  it.each([
    ['off', { features: { waystoneRegtest: false } }],
    ['absent', { features: {} }],
    ['in a config without features', { families: {} }],
    ['in a config that is not loaded', undefined],
  ])("hands the demo the screen's config as it is and answers its refusal when the switch is %s", (_case, config) => {
    // The package's rule: only `config.features.waystoneRegtest === true` lets the demo run.
    mockDemo.mockImplementation(({ config: given }: { config?: { features?: { waystoneRegtest?: unknown } } }) => {
      if (given?.features?.waystoneRegtest !== true) {
        throw Object.assign(new Error('off'), { code: 'waystone-feature-disabled' });
      }
      return { label: 'experimental-offline-demo' };
    });

    expect(runWaystoneDemo('secp521r1', config)).toEqual({ kind: 'error', code: 'waystone-feature-disabled' });
    expect(mockDemo).toHaveBeenCalledWith({ env: 'loc', keyType: 'secp521r1', config });
  });

  it.each([
    ['the package lacks the demo', () => delete mockWallet.runWaystoneOfflineDemo],
    ['the page is production', () => (mockEnv.page = 'prd')],
    ['the build is production', () => (mockEnv.build = 'prd')],
  ])('answers unavailable in this app version and runs nothing when %s', (_case, arrange) => {
    arrange();

    expect(runWaystoneDemo('secp521r1', CONFIG)).toEqual({ kind: 'error', code: 'unavailable-in-app' });
    expect(mockDemo).not.toHaveBeenCalled();
  });
});

describe('live regtest wallet (contract v2)', () => {
  // A stand-in for the package's WaystoneLiveWallet: it records how it was made and answers per method.
  const made: { api: WaystoneLiveApi; env: string; config: unknown; keyType: string }[] = [];
  const methods = {
    address: jest.fn(),
    faucet: jest.fn(),
    account: jest.fn(),
    send: jest.fn(),
    dispose: jest.fn(),
  };
  let refuseToMake: unknown;
  class FakeLiveWallet {
    constructor(options: { api: WaystoneLiveApi; env: string; config: unknown; keyType: string }) {
      if (refuseToMake !== undefined) throw refuseToMake;
      made.push(options);
      Object.assign(this, methods);
    }
  }

  function liveApi() {
    const answer = jest.fn(function (this: unknown, ...args: unknown[]) {
      return Promise.resolve({ self: this, args });
    });
    return {
      waystoneLiveAddress: answer,
      waystoneLiveFaucet: answer,
      waystoneLiveAccount: answer,
      waystoneLivePrepare: answer,
      waystoneLiveSubmit: answer,
      getConfig: jest.fn(),
    };
  }

  // The wallet the adapter opens; every case below has the package's class and all five calls.
  function opened(api: unknown, config: unknown): WaystoneLiveSession {
    const live = openWaystoneLiveWallet(api, 'secp521r1', config);
    if (!live) throw new Error('the adapter opened no live wallet');
    return live;
  }

  beforeEach(() => {
    made.length = 0;
    refuseToMake = undefined;
    mockWallet.WaystoneLiveWallet = FakeLiveWallet;
    Object.values(methods).forEach((method) => method.mockReset());
  });

  it('is available where the package exports it and neither page nor build is production', () => {
    expect(waystoneLiveAvailable()).toBe(true);
    mockEnv.page = 'prd';
    expect(waystoneLiveAvailable()).toBe(false);
    mockEnv.page = 'loc';
    mockEnv.build = 'prd';
    expect(waystoneLiveAvailable()).toBe(false);
    mockEnv.build = 'loc';
    mockWallet.WaystoneLiveWallet = 'WaystoneLiveWallet';
    expect(waystoneLiveAvailable()).toBe(false);
  });

  it('offers the page and its route with the live wallet alone', async () => {
    delete mockWallet.WaystoneRegtestExperiment;
    delete mockWallet.runWaystoneOfflineDemo;
    expect(waystoneAvailable()).toBe(true);
    await expect(waystoneRoute()).resolves.toBeNull();
  });

  it('needs all five calls on the client', () => {
    expect(waystoneLiveApiAvailable(liveApi())).toBe(true);
    expect(waystoneLiveApiAvailable({ ...liveApi(), waystoneLiveSubmit: undefined })).toBe(false);
    expect(waystoneLiveApiAvailable({ ...liveApi(), waystoneLiveAccount: 'account' })).toBe(false);
    expect(waystoneLiveApiAvailable(walletApi())).toBe(false);
    expect(waystoneLiveApiAvailable(null)).toBe(false);
    expect(waystoneLiveApiAvailable('api')).toBe(false);
  });

  it.each([
    ['the package lacks it', () => delete mockWallet.WaystoneLiveWallet, liveApi()],
    ['the client lacks a call', () => undefined, walletApi()],
    ['the page is production', () => (mockEnv.page = 'prd'), liveApi()],
    ['the build is production', () => (mockEnv.build = 'prd'), liveApi()],
  ])('opens nothing and calls nothing when %s', (_case, arrange, api) => {
    arrange();

    expect(openWaystoneLiveWallet(api, 'secp521r1', CONFIG)).toBeUndefined();
    expect(made).toHaveLength(0);
  });

  it("makes the package's wallet with only the five calls of the session, the page's environment, the config and the key type", async () => {
    const api = liveApi();
    expect(openWaystoneLiveWallet(api, 'secp256k1+secp521r1', CONFIG)).toBeDefined();

    expect(made).toHaveLength(1);
    const { api: calls, env, config, keyType } = made[0];
    expect([env, config, keyType]).toEqual(['loc', CONFIG, 'secp256k1+secp521r1']);
    expect(Object.keys(calls).sort()).toEqual([
      'waystoneLiveAccount',
      'waystoneLiveAddress',
      'waystoneLiveFaucet',
      'waystoneLivePrepare',
      'waystoneLiveSubmit',
    ]);
    // Each call reaches the session's client, on that client, with its arguments.
    const request = { keyType: 'secp521r1', publicKey: '02ab', address: 'bcrt1zabc' };
    await expect(calls.waystoneLiveAddress(request)).resolves.toEqual({ self: api, args: [request] });
    await expect(calls.waystoneLiveFaucet()).resolves.toEqual({ self: api, args: [] });
    await expect(calls.waystoneLiveAccount()).resolves.toEqual({ self: api, args: [] });
    const prepare = { destination: 'bcrt1zdef', amountSats: 1000 };
    await expect(calls.waystoneLivePrepare(prepare)).resolves.toEqual({ self: api, args: [prepare] });
    const submit = { prepareId: 'p1', signedTx: '02000000' };
    await expect(calls.waystoneLiveSubmit(submit)).resolves.toEqual({ self: api, args: [submit] });
    expect(api.getConfig).not.toHaveBeenCalled();
  });

  it('answers every method with its value', async () => {
    const values = {
      address: { address: 'bcrt1zabc', scriptPubKey: '5220ab', keyType: 'secp521r1' },
      faucet: { requestId: 'f1', status: 'queued' },
      account: { balanceSats: 5000 },
      send: { paymentId: 'p1', txid: 't1', status: 'queued' },
    };
    methods.address.mockResolvedValue(values.address);
    methods.faucet.mockResolvedValue(values.faucet);
    methods.account.mockResolvedValue(values.account);
    methods.send.mockResolvedValue(values.send);
    const live = opened(liveApi(), CONFIG);

    await expect(live.address()).resolves.toEqual({ kind: 'ok', value: values.address });
    await expect(live.faucet()).resolves.toEqual({ kind: 'ok', value: values.faucet });
    await expect(live.account()).resolves.toEqual({ kind: 'ok', value: values.account });
    const request = { destination: 'bcrt1zdef', amountSats: 2000 };
    await expect(live.send(request)).resolves.toEqual({ kind: 'ok', value: values.send });
    expect(methods.send).toHaveBeenCalledWith(request);
  });

  it.each(WAYSTONE_LIVE_ERROR_CODES)('answers the package error %s with its code', async (code) => {
    methods.send.mockRejectedValue(Object.assign(new Error(code), { code }));
    const live = opened(liveApi(), CONFIG);

    await expect(live.send({ destination: 'bcrt1zdef', amountSats: 2000 })).resolves.toEqual({ kind: 'error', code });
  });

  it("keeps wallet-api's retryAfter of a refusal, which the package hands on as its cause", async () => {
    methods.faucet.mockRejectedValue(
      Object.assign(new Error('limited'), { code: 'waystone-faucet-limited', cause: { status: 429, retryAfter: 120 } }),
    );
    const live = opened(liveApi(), CONFIG);

    await expect(live.faucet()).resolves.toEqual({ kind: 'error', code: 'waystone-faucet-limited', retryAfter: 120 });
  });

  it.each([
    ['a cause without retryAfter', { status: 429 }],
    ['a retryAfter that is no number', { retryAfter: '120' }],
    ['a cause that is no object', 'limited'],
  ])('answers no retryAfter for %s', async (_case, cause) => {
    methods.faucet.mockRejectedValue(Object.assign(new Error('limited'), { code: 'waystone-faucet-limited', cause }));
    const live = opened(liveApi(), CONFIG);

    await expect(live.faucet()).resolves.toEqual({ kind: 'error', code: 'waystone-faucet-limited' });
  });

  it.each([
    ['an error with another code', Object.assign(new Error('x'), { code: 'waystone-demo-failed' })],
    ['a thrown null', null],
  ])('answers %s as failed', async (_case, error) => {
    methods.account.mockRejectedValue(error);
    const live = opened(liveApi(), CONFIG);

    await expect(live.account()).resolves.toEqual({ kind: 'error', code: 'failed' });
  });

  it('wipes the keys with dispose, also when the package fails at it', () => {
    const live = opened(liveApi(), CONFIG);
    live.dispose();
    expect(methods.dispose).toHaveBeenCalledTimes(1);

    methods.dispose.mockImplementation(() => {
      throw new Error('already disposed');
    });
    expect(() => live.dispose()).not.toThrow();
  });

  it('answers every call with the refusal of a wallet the package does not make, and holds no key', async () => {
    refuseToMake = Object.assign(new Error('off'), { code: 'waystone-feature-disabled' });
    const live = opened(liveApi(), { features: {} });
    const refusal = { kind: 'error', code: 'waystone-feature-disabled' };

    await expect(live.address()).resolves.toEqual(refusal);
    await expect(live.faucet()).resolves.toEqual(refusal);
    await expect(live.account()).resolves.toEqual(refusal);
    await expect(live.send({ destination: 'bcrt1zdef', amountSats: 2000 })).resolves.toEqual(refusal);
    expect(() => live.dispose()).not.toThrow();
    expect(made).toHaveLength(0);
  });
});
