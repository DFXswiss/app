// The Spark switch against the real packages: the real wallet-client builds the real SparkDeviceSession of
// @dfx.swiss/wallet on the real WalletApi of @dfx.swiss/core. Only the two ends are replaced: the Breez SDK module
// (its WebAssembly), whose factory records that it was loaded, and `fetch`, which records every request. With the
// spark family of wallet-api off, neither may happen; with it on, the module is loaded, which shows that this test
// would see it. The app has no Spark switch of its own.
import { TextDecoder, TextEncoder } from 'util';

const mockSdkLoaded = jest.fn();
const mockWalletState = {
  session: { status: 'idle', attempt: 0 },
  balance: { sats: null, syncedAt: null, loading: false },
  payments: { items: [], loading: false },
  sends: { open: [], recent: [], loading: false },
  refresh: () => Promise.resolve(),
};

jest.mock('@breeztech/breez-sdk-spark/web', () => {
  mockSdkLoaded();
  return {
    __esModule: true,
    default: () => Promise.resolve(),
    defaultExternalSigners: () => {
      throw new Error('no signer in this test');
    },
  };
});
// The screen state of the package's hook needs the DFX API context of the app; the session it is given is the real one.
// The lookup routes of scan to pay are only handed on with the wallet; nothing here calls them.
const mockLookupRoutes = { createLnurlLookup: jest.fn(), getLnurlLookup: jest.fn(), renewLnurlLookup: jest.fn() };
jest.mock('@dfx.swiss/react', () => ({ useSparkWallet: () => mockWalletState, useWalletApi: () => mockLookupRoutes }));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ locale: 'en-US', translate: (_namespace: string, text: string) => text }),
}));

import { act, render, screen, waitFor } from '@testing-library/react';
import type { JSX } from 'react';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';

type SparkModule = typeof import('../components/home/wallet/passkey-spark');

const fetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
const requests: string[] = [];
let spark: SparkModule;

const keys = {
  wipe: jest.fn(),
  mnemonic: () => 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  sparkIdentity: () => ({ publicKey: new Uint8Array(33), address: 'spark1device' }),
} as unknown as NonNullable<OpenPasskey['keys']>;
const open: OpenPasskey = { token: 'wallet-token', accountId: 'account-1', keys, bitcoinNetwork: 'regtest' };
const SPARK_ON = { families: { spark: true }, sparkNetwork: 'regtest', networks: { Spark: true, Lightning: true } };

function desk(
  config: { families: { spark?: boolean }; sparkNetwork?: unknown; networks?: object } | undefined,
): JSX.Element {
  return (
    <spark.PasskeySparkScope open={open} config={config}>
      <span data-testid="desk">desk</span>
      <spark.PasskeySparkBalance currency="CHF" />
    </spark.PasskeySparkScope>
  );
}

beforeAll(() => {
  // jsdom has neither; the wallet package needs both when it loads.
  Object.assign(globalThis, { TextEncoder, TextDecoder });
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: (url: unknown) => {
      requests.push(String(url));
      return Promise.reject(new TypeError('no network in this test'));
    },
  });
  // Loaded only now, after the two globals exist.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  spark = require('../components/home/wallet/passkey-spark') as SparkModule;
});

beforeEach(() => {
  requests.length = 0;
});

afterAll(() => {
  if (fetchDescriptor) Object.defineProperty(globalThis, 'fetch', fetchDescriptor);
  else delete (globalThis as { fetch?: unknown }).fetch;
});

// The off positions run first: the Breez SDK module is loaded at most once per test file.
describe('Spark switched off', () => {
  it.each([
    ['wallet-api has the spark family off', { families: { spark: false }, sparkNetwork: 'regtest' }],
    ['wallet-api has not answered its config yet', undefined],
  ])('loads no Breez WebAssembly and sends no request while %s', async (_name, config) => {
    const view = render(desk(config));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(screen.getByTestId('desk')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-balance')).not.toBeInTheDocument();
    expect(mockSdkLoaded).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
    view.unmount();
    expect(mockSdkLoaded).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
  });
});

// A Spark network this build does not take, against the real package: the package refuses it before anything is
// loaded or sent. These cases run before the session starts for the first time, so they would see the module load.
describe('a Spark network named by wallet-api that this build does not take', () => {
  type Client = typeof import('../components/home/wallet/wallet-client');
  const client = () =>
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    (require('../components/home/wallet/wallet-client') as Client).createWalletClient();

  it.each([
    [
      'an unknown network',
      { families: { spark: true }, sparkNetwork: 'signet', networks: { Spark: true, Lightning: true } },
      'invalid-network',
    ],
    [
      'no text',
      { families: { spark: true }, sparkNetwork: 7, networks: { Spark: true, Lightning: true } },
      'invalid-network',
    ],
  ])(
    'is refused for %s: Lightning is unavailable, no Breez WebAssembly is loaded and no request is sent',
    async (_name, config, code) => {
      expect(() => client().sparkSession(open, config)).toThrow(expect.objectContaining({ code }));

      const view = render(desk(config));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      expect(screen.getByRole('status')).toHaveTextContent('Lightning could not be started for this wallet.');
      expect(mockSdkLoaded).not.toHaveBeenCalled();
      expect(requests).toEqual([]);
      view.unmount();
      expect(requests).toEqual([]);
    },
  );
});

describe('Spark switched on', () => {
  it('starts the device session, which loads the signer module, and reaches nothing but wallet-api', async () => {
    expect(mockSdkLoaded).not.toHaveBeenCalled();
    const view = render(desk(SPARK_ON));

    await waitFor(() => expect(mockSdkLoaded).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('passkey-spark-balance')).toBeInTheDocument();

    // The signer of this test gives no keys, so the session announces nothing; whatever it did send went to
    // wallet-api's Spark routes.
    view.unmount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    for (const url of requests) expect(url).toMatch(/\/v1\/wallet\/spark\//);
  });
});
