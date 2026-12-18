// The adapter of the Waystone regtest experiment: the package export and the wallet-api calls present or absent, the
// production refusal, the error codes, and the route that answers 404 like an unknown path.
const mockWallet: Record<string, unknown> = { __esModule: true };
const mockEnv = { page: 'loc', build: 'loc' };
const mockLoadWalletFeatures = jest.fn();
const mockFeatureEnabled = jest.fn();

jest.mock('@dfx.swiss/wallet', () => mockWallet);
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
  runWaystoneExperiment,
  WAYSTONE_ERROR_CODES,
  WAYSTONE_FEATURE,
  waystoneApiAvailable,
  waystoneExperimentAvailable,
  waystoneRoute,
  type WaystoneApi,
} from '../util/waystone-experiment';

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
    ['the package lacks the experiment', () => delete mockWallet.WaystoneRegtestExperiment],
    ['the page is production', () => (mockEnv.page = 'prd')],
  ])('answers 404 without loading the config when %s', async (_case, arrange) => {
    arrange();

    await expect(routeStatus()).resolves.toBe(404);
    expect(mockLoadWalletFeatures).not.toHaveBeenCalled();
  });
});
