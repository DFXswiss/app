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
  waystoneRoute,
  type WaystoneApi,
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
