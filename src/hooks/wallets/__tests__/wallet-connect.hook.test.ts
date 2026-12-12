// useWalletConnect around the wagmi actions: the wallet list, the reconnect on mount, and the connect, sign, chain
// switch and transaction calls, including how a failure or a rejection in the wallet reaches the caller.

const mockGetConnection = jest.fn();
const mockGetConnections = jest.fn();
const mockGetConnectors = jest.fn();
const mockConnect = jest.fn();
const mockDisconnect = jest.fn();
const mockReconnect = jest.fn();
const mockSignMessage = jest.fn();
const mockSwitchChain = jest.fn();
const mockSendTransaction = jest.fn();
const mockGetConnectorClient = jest.fn();
const mockReadContract = jest.fn();
const mockSimulateContract = jest.fn();
const mockWriteContract = jest.fn();
const mockWatchConnection = jest.fn();
const mockProviderOn = jest.fn();
const mockProviderRemoveListener = jest.fn();
const mockProviderRequest = jest.fn();
let mockIsMobile = false;

jest.mock('@dfx.swiss/react', () => ({
  AssetType: { COIN: 'Coin', TOKEN: 'Token' },
  Blockchain: { ETHEREUM: 'Ethereum', POLYGON: 'Polygon' },
}));

jest.mock('@wagmi/core', () => ({
  BaseError: class BaseError extends Error {},
  getConnection: (...args: unknown[]) => mockGetConnection(...args),
  getConnections: (...args: unknown[]) => mockGetConnections(...args),
  getConnectors: (...args: unknown[]) => mockGetConnectors(...args),
  getConnectorClient: (...args: unknown[]) => mockGetConnectorClient(...args),
  connect: (...args: unknown[]) => mockConnect(...args),
  disconnect: (...args: unknown[]) => mockDisconnect(...args),
  reconnect: (...args: unknown[]) => mockReconnect(...args),
  signMessage: (...args: unknown[]) => mockSignMessage(...args),
  switchChain: (...args: unknown[]) => mockSwitchChain(...args),
  sendTransaction: (...args: unknown[]) => mockSendTransaction(...args),
  readContract: (...args: unknown[]) => mockReadContract(...args),
  simulateContract: (...args: unknown[]) => mockSimulateContract(...args),
  writeContract: (...args: unknown[]) => mockWriteContract(...args),
  watchConnection: (...args: unknown[]) => mockWatchConnection(...args),
}));

// the real viem, which needs the encoders jsdom does not provide
jest.mock('viem', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('viem');
});

jest.mock('../../../wagmi.config', () => ({ config: { id: 'config' }, WALLET_CONNECT_PROJECT_ID: 'project' }));

jest.mock('../../web3.hook', () => ({
  useWeb3: () => ({ toChainId: (blockchain: string) => (blockchain === 'Ethereum' ? '1' : '137') }),
}));

jest.mock('react-device-detect', () => ({
  get isMobile() {
    return mockIsMobile;
  },
}));

import { Asset, AssetType, Blockchain } from '@dfx.swiss/react';
import { renderHook, waitFor } from '@testing-library/react';
import BigNumber from 'bignumber.js';
import { EventEmitter } from 'events';
import { createWalletClient, custom, numberToHex, parseEther, parseUnits, UserRejectedRequestError } from 'viem';
import { sendTransaction as viemSendTransaction } from 'viem/actions';
import { UserRejectedError } from '../../../util/user-rejection';
import { useWalletConnect } from '../wallet-connect.hook';

const ADDRESS = '0x1234567890123456789012345678901234567890';
let walletProvider: Record<string, unknown>;
const connector = { id: 'walletConnect', uid: 'walletConnect-uid', getProvider: () => Promise.resolve(walletProvider) };

// A WalletConnect session as @walletconnect/ethereum-provider 2.26.1 and @walletconnect/universal-provider 2.26.1 run
// it, reduced to the events of a chain switch:
// - the wallet accepts wallet_switchEthereumChain, the eip155 provider sets the new default chain (providers/eip155.ts
//   lines 166-187), and the UniversalProvider emits chainChanged and the session's accounts on that chain, an empty
//   list when the session lists none (UniversalProvider.ts lines 500-533);
// - EthereumProvider takes both over and forwards them (EthereumProvider.ts lines 467-477);
// - the connector of @wagmi/connectors 8.2.5 disconnects on an empty list (walletConnect.ts lines 408-409).
// - a chain the wallet does not know fails the switch (4902, or -32603 from some wallets); the wallet then adds it on
//   wallet_addEthereumChain, answers, and reports the switch with its chainChanged session event only `reportAfter` ms
//   later (or never), which runs the same UniversalProvider path (onChainChanged -> setDefaultChain -> the emissions).
function walletConnectSession(
  sessionAccounts: string[],
  {
    exposeSigner = true,
    chainId: startChainId = 1,
    unknownChains = [] as number[],
    switchFailure = 4902,
    reportAfter,
  }: {
    exposeSigner?: boolean;
    chainId?: number;
    unknownChains?: number[];
    switchFailure?: number;
    reportAfter?: number;
  } = {},
) {
  const signerEvents = new EventEmitter();
  const providerEvents = new EventEmitter();
  const state = { chainId: startChainId, accounts: [ADDRESS] as string[], connected: true };
  const unknown = new Set(unknownChains);
  const accountsOn = (chainId: number) =>
    sessionAccounts.filter((account) => account.startsWith(`eip155:${chainId}:`)).map((a) => a.split(':')[2]);
  const walletSwitches = (chainId: number) => {
    signerEvents.emit('chainChanged', `${chainId}`);
    signerEvents.emit('accountsChanged', accountsOn(chainId));
  };

  signerEvents.on('chainChanged', (chainId: string) => {
    state.chainId = Number(chainId);
    providerEvents.emit('chainChanged', numberToHex(state.chainId));
  });
  signerEvents.on('accountsChanged', (accounts: string[]) => {
    state.accounts = accounts;
    providerEvents.emit('accountsChanged', accounts);
  });
  providerEvents.on('accountsChanged', (accounts: string[]) => {
    if (accounts.length === 0) state.connected = false;
  });
  // wagmi holds the connection of the connector until the connector disconnects
  mockGetConnections.mockImplementation(() =>
    state.connected ? [{ connector, accounts: state.accounts, chainId: state.chainId }] : [],
  );

  mockProviderRequest.mockImplementation(
    async ({ method, params }: { method: string; params: { chainId: string }[] }) => {
      const chainId = parseInt(params[0].chainId, 16);
      if (method === 'wallet_switchEthereumChain') {
        if (unknown.has(chainId)) {
          throw Object.assign(new Error(`Unrecognized chain ID "${params[0].chainId}".`), { code: switchFailure });
        }
        walletSwitches(chainId);
        return null;
      }
      if (method === 'wallet_addEthereumChain') {
        unknown.delete(chainId);
        if (reportAfter !== undefined) setTimeout(() => walletSwitches(chainId), reportAfter);
        return null;
      }
      throw new Error(`unexpected ${method}`);
    },
  );
  if (exposeSigner) walletProvider.signer = { events: signerEvents };
  walletProvider.events = providerEvents;
  Object.defineProperty(walletProvider, 'chainId', { get: () => state.chainId, configurable: true });

  // a session_update of the wallet that approves accounts on more chains reaches the app as accountsChanged with them
  const sessionUpdate = (accounts: string[]) => {
    sessionAccounts.push(...accounts);
    signerEvents.emit('accountsChanged', accountsOn(state.chainId));
  };

  return { state, signerEvents, providerEvents, sessionUpdate, walletSwitches };
}

// the connector's switchChain (connectors 8.2.5 src/walletConnect.ts lines 334-406): it asks the wallet to switch, and
// when that fails without a rejection it asks the wallet to add the chain and returns on the wallet's answer
async function connectorSwitch(chainId: number) {
  const request = walletProvider.request as typeof mockProviderRequest;
  try {
    await request({ method: 'wallet_switchEthereumChain', params: [{ chainId: numberToHex(chainId) }] });
  } catch {
    await request({ method: 'wallet_addEthereumChain', params: [{ chainId: numberToHex(chainId) }] });
  }
}

// the emit the hook puts on the UniversalProvider's emitter before it reconnects on mount, which drops only the empty
// account list of a chain change, for the life of the provider
async function chainChangeFilter(signerEvents: EventEmitter) {
  await waitFor(() => expect(signerEvents.emit).not.toBe(EventEmitter.prototype.emit));
  return signerEvents.emit;
}

// lets the pending promises run until the condition holds
async function settle(condition: () => boolean) {
  for (let i = 0; i < 1000 && !condition(); i++) await Promise.resolve();
  expect(condition()).toBe(true);
}

// Holds every timer set from now on, so the test decides when the wallet reports and when a wait of the app ends:
// `run(ms)` runs the held timers of that delay.
function holdTimers() {
  const held = new Map<number, { callback: () => void; ms: number }>();
  let nextId = 1;
  jest.spyOn(global, 'setTimeout').mockImplementation(((callback: () => void, ms = 0) => {
    held.set(nextId, { callback, ms });
    return nextId++;
  }) as unknown as typeof setTimeout);
  jest.spyOn(global, 'clearTimeout').mockImplementation(((id: number) => {
    held.delete(id);
  }) as unknown as typeof clearTimeout);

  return {
    has: (ms: number) => Array.from(held.values()).some((timer) => timer.ms === ms),
    run: (ms: number) => {
      Array.from(held.entries())
        .filter(([, timer]) => timer.ms === ms)
        .forEach(([id, timer]) => {
          held.delete(id);
          timer.callback();
        });
    },
  };
}

function runTimersAtOnce() {
  jest.spyOn(global, 'setTimeout').mockImplementation(((callback: () => void) => {
    callback();
    return 0;
  }) as unknown as typeof setTimeout);
}

const listing = (id: string, desktop: string, mobile: string) => ({
  id,
  name: `Wallet ${id}`,
  desktop: { native: desktop },
  mobile: { native: mobile },
  image_url: { md: `${id}.png` },
});

const originalFetch = global.fetch;
let fetchMock: jest.Mock;

async function setup() {
  const hook = renderHook(() => useWalletConnect());
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  return hook;
}

beforeEach(() => {
  walletProvider = {
    events: { on: mockProviderOn, removeListener: mockProviderRemoveListener },
    request: mockProviderRequest,
    session: { topic: 'session' },
  };
  mockIsMobile = false;
  mockGetConnection.mockReturnValue({ status: 'connected', isDisconnected: false, chainId: 1 });
  mockWatchConnection.mockImplementation(() => {
    throw new Error('watchConnection is only used while wagmi is reconnecting or connecting');
  });
  mockGetConnections.mockReturnValue([{ connector, accounts: [ADDRESS], chainId: 1 }]);
  mockGetConnectors.mockReturnValue([{ id: 'injected' }, connector]);
  mockConnect.mockResolvedValue({ accounts: [ADDRESS] });
  mockDisconnect.mockResolvedValue(undefined);
  mockReconnect.mockResolvedValue([]);
  // the wallet does not know the chain, so the switch goes on through wagmi
  mockProviderRequest.mockRejectedValue(Object.assign(new Error('Unrecognized chain ID.'), { code: 4902 }));
  fetchMock = jest.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ listings: {} }) });
  (global as any).fetch = fetchMock;
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  global.fetch = originalFetch;
});

describe('wallets', () => {
  const listings = { a: listing('a', 'desktop-a:', 'mobile-a:'), b: listing('b', '', 'mobile-b:') };

  it('lists the wallets with a desktop link on desktop', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({ listings }) });

    const { result } = await setup();

    await waitFor(() =>
      expect(result.current.wallets).toEqual([
        { id: 'a', name: 'Wallet a', deepLink: 'desktop-a:', imageUrl: 'a.png' },
      ]),
    );
    expect(fetchMock).toHaveBeenCalledWith('https://explorer-api.walletconnect.com/v3/wallets?projectId=project');
  });

  it('lists the wallets with a mobile link on mobile', async () => {
    mockIsMobile = true;
    fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({ listings }) });

    const { result } = await setup();

    await waitFor(() => expect(result.current.wallets.map((w) => w.deepLink)).toEqual(['mobile-a:', 'mobile-b:']));
  });

  it('lists no wallets when the list cannot be loaded', async () => {
    fetchMock.mockResolvedValue({ ok: false, statusText: 'Forbidden' });

    const { result } = await setup();

    await waitFor(() =>
      expect(console.warn).toHaveBeenCalledWith('Failed to fetch WalletConnect wallets:', 'Forbidden'),
    );
    expect(result.current.wallets).toEqual([]);
  });

  it('lists no wallets when the request fails', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));

    const { result } = await setup();

    await waitFor(() => expect(console.warn).toHaveBeenCalledWith('Failed to fetch WalletConnect wallets:', 'offline'));
    expect(result.current.wallets).toEqual([]);
  });
});

describe('reconnect on mount', () => {
  it('reconnects a disconnected session', async () => {
    mockGetConnection.mockReturnValue({ isDisconnected: true });

    await setup();

    await waitFor(() => expect(mockReconnect).toHaveBeenCalledWith({ id: 'config' }, { connectors: [connector] }));
  });

  it('leaves a connected session as it is', async () => {
    await setup();

    expect(mockReconnect).not.toHaveBeenCalled();
  });

  it('logs a failed reconnect instead of leaving it unhandled', async () => {
    mockGetConnection.mockReturnValue({ isDisconnected: true });
    mockReconnect.mockRejectedValue(new Error('Relay unreachable'));

    await setup();

    await waitFor(() =>
      expect(console.warn).toHaveBeenCalledWith('Failed to reconnect WalletConnect:', 'Relay unreachable'),
    );
  });
});

describe('connect', () => {
  it('connects on the chain of the blockchain and returns the account', async () => {
    const onConnectUri = jest.fn();
    const { result } = await setup();

    await expect(result.current.connect(Blockchain.POLYGON, onConnectUri)).resolves.toBe(ADDRESS);

    expect(mockDisconnect).toHaveBeenCalledWith({ id: 'config' }, { connector });
    expect(mockProviderOn).toHaveBeenCalledWith('display_uri', onConnectUri);
    expect(mockConnect).toHaveBeenCalledWith({ id: 'config' }, { chainId: '137', connector });
    // the listener goes once the connect has ended, after it was added
    expect(mockProviderRemoveListener).toHaveBeenCalledWith('display_uri', onConnectUri);
    expect(mockProviderRemoveListener.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockConnect.mock.invocationCallOrder[0],
    );
  });

  it('removes the URI listener when the connect fails', async () => {
    const onConnectUri = jest.fn();
    mockConnect.mockRejectedValue(Object.assign(new Error('long'), { shortMessage: 'Connection failed.' }));
    const { result } = await setup();

    await expect(result.current.connect(Blockchain.ETHEREUM, onConnectUri)).rejects.toThrow('Connection failed.');
    expect(mockProviderOn).toHaveBeenCalledWith('display_uri', onConnectUri);
    expect(mockProviderRemoveListener).toHaveBeenCalledWith('display_uri', onConnectUri);
  });

  it('shows the URI of a second connect only to its own listener', async () => {
    const listeners = new Set<(uri: string) => void>();
    mockProviderOn.mockImplementation((_event: string, listener: (uri: string) => void) => listeners.add(listener));
    mockProviderRemoveListener.mockImplementation((_event: string, listener: (uri: string) => void) =>
      listeners.delete(listener),
    );
    mockConnect.mockImplementation(async () => {
      listeners.forEach((listener) => listener('wc:uri'));
      return { accounts: [ADDRESS] };
    });
    const first = jest.fn();
    const second = jest.fn();
    const { result } = await setup();

    await result.current.connect(Blockchain.ETHEREUM, first);
    await result.current.connect(Blockchain.ETHEREUM, second);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it('fails when there is no WalletConnect connector', async () => {
    mockGetConnectors.mockReturnValue([{ id: 'injected' }]);
    const { result } = await setup();

    await expect(result.current.connect(Blockchain.ETHEREUM, jest.fn())).rejects.toThrow(
      'WalletConnect connector not found',
    );
  });

  it('fails with the short message when the previous session cannot be ended', async () => {
    mockDisconnect.mockRejectedValue(Object.assign(new Error('long'), { shortMessage: 'Disconnect failed.' }));
    const { result } = await setup();

    await expect(result.current.connect(Blockchain.ETHEREUM, jest.fn())).rejects.toThrow('Disconnect failed.');
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it('cancels when the user rejects the session', async () => {
    mockConnect.mockRejectedValue(new UserRejectedRequestError(new Error('User rejected.')));
    const { result } = await setup();

    await expect(result.current.connect(Blockchain.ETHEREUM, jest.fn())).rejects.toBeInstanceOf(UserRejectedError);
  });
});

describe('signMessage', () => {
  it('signs the message with the account', async () => {
    mockSignMessage.mockResolvedValue('0xsignature');
    const { result } = await setup();

    await expect(result.current.signMessage('message', ADDRESS, Blockchain.ETHEREUM)).resolves.toBe('0xsignature');
    expect(mockSignMessage).toHaveBeenCalledWith({ id: 'config' }, { message: 'message', account: ADDRESS, connector });
  });

  it('fails with the message when there is no short message', async () => {
    mockSignMessage.mockRejectedValue(new Error('Request expired'));
    const { result } = await setup();

    await expect(result.current.signMessage('message', ADDRESS, Blockchain.ETHEREUM)).rejects.toThrow(
      'Request expired',
    );
  });

  it('fails with a generic message when the error has none', async () => {
    mockSignMessage.mockRejectedValue({});
    const { result } = await setup();

    await expect(result.current.signMessage('message', ADDRESS, Blockchain.ETHEREUM)).rejects.toThrow(
      'An unexpected error occurred.',
    );
  });
});

describe('the session account across a chain switch of the app', () => {
  const ONLY_MAINNET = [`eip155:1:${ADDRESS}`];

  it('stays connected with the account when the wallet switches to a chain the session lists none for', async () => {
    const { state, signerEvents } = walletConnectSession([...ONLY_MAINNET]);
    mockSignMessage.mockResolvedValue('0xsignature');
    const { result } = await setup();
    const filter = await chainChangeFilter(signerEvents);
    runTimersAtOnce();

    await expect(result.current.requestChangeToBlockchain(Blockchain.POLYGON)).resolves.toBeUndefined();

    expect(state).toEqual({ chainId: 137, accounts: [ADDRESS], connected: true });
    await expect(result.current.signMessage('message', ADDRESS, Blockchain.POLYGON)).resolves.toBe('0xsignature');
    // only the filter of a chain change is on the emitter: an empty list afterwards (the wallet ends the session) still
    // disconnects
    expect(signerEvents.emit).toBe(filter);
    signerEvents.emit('accountsChanged', []);
    expect(state.connected).toBe(false);
  });

  it('takes the accounts of a session_update that follows the reply of the wallet', async () => {
    const { state, sessionUpdate } = walletConnectSession([...ONLY_MAINNET]);
    const { result } = await setup();
    runTimersAtOnce();

    await result.current.requestChangeToBlockchain(Blockchain.POLYGON);
    sessionUpdate([`eip155:137:${ADDRESS}`]);

    expect(state).toEqual({ chainId: 137, accounts: [ADDRESS], connected: true });
  });

  it('passes the accounts of a session that lists the chain', async () => {
    const other = '0x0000000000000000000000000000000000000137';
    const { state } = walletConnectSession([...ONLY_MAINNET, `eip155:137:${other}`]);
    const { result } = await setup();
    runTimersAtOnce();

    await result.current.requestChangeToBlockchain(Blockchain.POLYGON);

    expect(state).toEqual({ chainId: 137, accounts: [other], connected: true });
  });

  it('leaves the switch as it is when the provider has no UniversalProvider emitter', async () => {
    const { state } = walletConnectSession([...ONLY_MAINNET], { exposeSigner: false });
    const { result } = await setup();
    runTimersAtOnce();

    await expect(result.current.requestChangeToBlockchain(Blockchain.POLYGON)).resolves.toBeUndefined();

    expect(state).toEqual({ chainId: 137, accounts: [], connected: false });
  });

  it('leaves the switch as it is when the UniversalProvider emitter has no emit', async () => {
    const { state } = walletConnectSession([...ONLY_MAINNET], { exposeSigner: false });
    walletProvider.signer = { events: {} };
    const { result } = await setup();
    runTimersAtOnce();

    await expect(result.current.requestChangeToBlockchain(Blockchain.POLYGON)).resolves.toBeUndefined();

    expect(state.connected).toBe(false);
  });

  it.each([
    ['the first', [0, 1]],
    ['the second', [1, 0]],
  ])('keeps the account across two overlapping switches when %s ends first', async (_case, order) => {
    const { state, signerEvents } = walletConnectSession([...ONLY_MAINNET]);
    // each switch waits for the wallet's reply until the test releases it; the reply then runs the provider's events
    const reply = mockProviderRequest.getMockImplementation() as (args: unknown) => unknown;
    const pending: (() => void)[] = [];
    mockProviderRequest.mockImplementation(
      (args: unknown) => new Promise((resolve) => pending.push(() => resolve(reply(args)))),
    );
    const { result } = await setup();
    const filter = await chainChangeFilter(signerEvents);
    runTimersAtOnce();
    const settle = async (condition: () => boolean) => {
      for (let i = 0; i < 50 && !condition(); i++) await Promise.resolve();
      expect(condition()).toBe(true);
    };

    const switches = [
      result.current.requestChangeToBlockchain(Blockchain.POLYGON),
      result.current.requestChangeToBlockchain(Blockchain.POLYGON),
    ];
    await settle(() => pending.length === 2);

    pending[order[0]]();
    await switches[order[0]];
    expect(state).toEqual({ chainId: 137, accounts: [ADDRESS], connected: true });

    pending[order[1]]();
    await switches[order[1]];
    expect(state).toEqual({ chainId: 137, accounts: [ADDRESS], connected: true });

    // after both, the emitter has only the filter of a chain change, so an empty list on its own disconnects
    expect(signerEvents.emit).toBe(filter);
    signerEvents.emit('accountsChanged', []);
    expect(state.connected).toBe(false);
  });

  it.each([
    ['at once', 0, 4902],
    ['after 50 ms', 50, 4902],
    ['after 2 s', 2000, 4902],
    ['after 50 ms, the switch having failed with -32603', 50, -32603],
  ])(
    'stays connected when the wallet has to add the chain and reports the switch %s after its answer',
    async (_case, reportAfter, switchFailure) => {
      const { state, signerEvents } = walletConnectSession([...ONLY_MAINNET], {
        unknownChains: [137],
        reportAfter,
        switchFailure,
      });
      mockSwitchChain.mockImplementation(() => connectorSwitch(137));
      const { result } = await setup();
      const filter = await chainChangeFilter(signerEvents);
      const timers = holdTimers();

      const change = result.current.requestChangeToBlockchain(Blockchain.POLYGON);
      // the wallet has answered the add, and the app waits for the wallet to follow
      await settle(() => timers.has(5000));

      timers.run(reportAfter);
      expect(state).toEqual({ chainId: 137, accounts: [ADDRESS], connected: true });

      timers.run(5000);
      await expect(change).resolves.toBeUndefined();

      expect(state).toEqual({ chainId: 137, accounts: [ADDRESS], connected: true });
      expect(mockProviderRequest).toHaveBeenCalledWith({
        method: 'wallet_addEthereumChain',
        params: [{ chainId: '0x89' }],
      });
      expect(signerEvents.emit).toBe(filter);
    },
  );

  it('leaves only the filter of a chain change on the emitter when the wallet rejects the switch', async () => {
    const { signerEvents } = walletConnectSession([...ONLY_MAINNET]);
    mockProviderRequest.mockRejectedValue(Object.assign(new Error('Request denied.'), { code: 4001 }));
    const { result } = await setup();
    const filter = await chainChangeFilter(signerEvents);

    await expect(result.current.requestChangeToBlockchain(Blockchain.POLYGON)).rejects.toBeInstanceOf(
      UserRejectedError,
    );

    expect(signerEvents.emit).toBe(filter);
  });
});

// Owner decision: a chain change the user starts in the wallet, to a chain the session lists no account for (one the
// app does not cover, such as Gnosis 100), keeps the connection and its account as with @wagmi/connectors 5; the app's
// next send runs on the asset's chain without a new connect. For a chain the session has approved the provider only
// sets its default chain and sends nothing to the wallet, so the wallet's display may stay on the uncovered chain.
describe('a chain change the user starts in the wallet', () => {
  const ONLY_MAINNET = [`eip155:1:${ADDRESS}`];
  const GNOSIS = 100;

  it('keeps the connection and its account on a chain the session lists none for', async () => {
    const { state, signerEvents, walletSwitches } = walletConnectSession([...ONLY_MAINNET]);
    const { result } = await setup();
    const filter = await chainChangeFilter(signerEvents);
    mockSignMessage.mockResolvedValue('0xsignature');

    walletSwitches(GNOSIS);

    expect(state).toEqual({ chainId: GNOSIS, accounts: [ADDRESS], connected: true });
    expect(signerEvents.emit).toBe(filter);
    await expect(result.current.signMessage('message', ADDRESS, Blockchain.ETHEREUM)).resolves.toBe('0xsignature');
  });

  it('switches back to a chain of the app without a new connect', async () => {
    const { state, signerEvents, walletSwitches } = walletConnectSession([...ONLY_MAINNET]);
    const { result } = await setup();
    await chainChangeFilter(signerEvents);
    walletSwitches(GNOSIS);
    mockGetConnection.mockReturnValue({ status: 'connected', isDisconnected: false, chainId: GNOSIS });
    runTimersAtOnce();

    await expect(result.current.requestChangeToBlockchain(Blockchain.ETHEREUM)).resolves.toBeUndefined();

    expect(mockProviderRequest).toHaveBeenCalledWith({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: '0x1' }],
    });
    expect(state).toEqual({ chainId: 1, accounts: [ADDRESS], connected: true });
    expect(mockConnect).not.toHaveBeenCalled();
    expect(mockReconnect).not.toHaveBeenCalled();
  });

  it('takes the accounts again when the user changes back to a chain of the session in the wallet', async () => {
    const { state, signerEvents, walletSwitches } = walletConnectSession([...ONLY_MAINNET]);
    await setup();
    await chainChangeFilter(signerEvents);

    walletSwitches(GNOSIS);
    walletSwitches(1);

    expect(state).toEqual({ chainId: 1, accounts: [ADDRESS], connected: true });
  });

  it('still disconnects on an empty list the wallet sends on its own after the change', async () => {
    const { state, signerEvents, walletSwitches } = walletConnectSession([...ONLY_MAINNET]);
    await setup();
    await chainChangeFilter(signerEvents);

    walletSwitches(GNOSIS);
    expect(state.connected).toBe(true);
    await Promise.resolve();
    signerEvents.emit('accountsChanged', []);

    expect(state).toEqual({ chainId: GNOSIS, accounts: [], connected: false });
  });

  it('puts the filter on the emitter only once, also across a connect', async () => {
    const { state, signerEvents, walletSwitches } = walletConnectSession([...ONLY_MAINNET]);
    const { result } = await setup();
    const filter = await chainChangeFilter(signerEvents);

    await result.current.connect(Blockchain.ETHEREUM, jest.fn());
    walletSwitches(GNOSIS);

    expect(signerEvents.emit).toBe(filter);
    expect(state).toEqual({ chainId: GNOSIS, accounts: [ADDRESS], connected: true });
  });

  it('puts the filter on the emitter of a provider that was not there on mount when the user connects', async () => {
    const { state, signerEvents, walletSwitches } = walletConnectSession([...ONLY_MAINNET], { exposeSigner: false });
    const { result } = await setup();
    await waitFor(() => expect(mockGetConnection).toHaveBeenCalled());
    expect(signerEvents.emit).toBe(EventEmitter.prototype.emit);
    walletProvider.signer = { events: signerEvents };

    await result.current.connect(Blockchain.ETHEREUM, jest.fn());
    walletSwitches(GNOSIS);

    expect(signerEvents.emit).not.toBe(EventEmitter.prototype.emit);
    expect(state).toEqual({ chainId: GNOSIS, accounts: [ADDRESS], connected: true });
  });

  it('puts the filter on the emitter of a provider that was not there on mount when the app switches the chain', async () => {
    const { state, signerEvents, walletSwitches } = walletConnectSession([...ONLY_MAINNET], { exposeSigner: false });
    const { result } = await setup();
    await waitFor(() => expect(mockGetConnection).toHaveBeenCalled());
    walletProvider.signer = { events: signerEvents };
    runTimersAtOnce();

    await result.current.requestChangeToBlockchain(Blockchain.POLYGON);

    expect(signerEvents.emit).not.toBe(EventEmitter.prototype.emit);
    walletSwitches(GNOSIS);
    expect(state).toEqual({ chainId: GNOSIS, accounts: [ADDRESS], connected: true });
  });

  it.each([
    ['has no UniversalProvider emitter', () => undefined],
    ['has an emitter without emit', () => ({ events: {} })],
  ])('leaves a chain change as it is when the provider %s', async (_case, signer) => {
    const { state, signerEvents, walletSwitches } = walletConnectSession([...ONLY_MAINNET], { exposeSigner: false });
    walletProvider.signer = signer();
    await setup();
    await waitFor(() => expect(mockGetConnection).toHaveBeenCalled());

    walletSwitches(GNOSIS);

    expect(signerEvents.emit).toBe(EventEmitter.prototype.emit);
    expect(state).toEqual({ chainId: GNOSIS, accounts: [], connected: false });
  });
});

describe('requestChangeToBlockchain', () => {
  it('does nothing without a blockchain', async () => {
    const { result } = await setup();

    await expect(result.current.requestChangeToBlockchain()).resolves.toBeUndefined();
    expect(mockSwitchChain).not.toHaveBeenCalled();
  });

  it('does not switch to the chain already active', async () => {
    const { result } = await setup();

    await expect(result.current.requestChangeToBlockchain(Blockchain.ETHEREUM)).resolves.toBeUndefined();
    expect(mockSwitchChain).not.toHaveBeenCalled();
  });

  it('switches the chain in the wallet and gives the wallet time to follow', async () => {
    mockProviderRequest.mockResolvedValue(null);
    const { result } = await setup();
    const timeout = jest.spyOn(global, 'setTimeout').mockImplementation(((callback: () => void) => {
      callback();
      return 0;
    }) as unknown as typeof setTimeout);

    await expect(result.current.requestChangeToBlockchain(Blockchain.POLYGON)).resolves.toBeUndefined();

    expect(mockProviderRequest).toHaveBeenCalledWith({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: '0x89' }],
    });
    expect(mockSwitchChain).not.toHaveBeenCalled();
    expect(timeout).toHaveBeenCalledWith(expect.any(Function), 5000);
  });

  // wagmi's connector would take these as a failure, as their message does not say "user rejected", and ask to add
  // the chain instead
  it.each([
    ['the WalletConnect code', 5000],
    ['the EIP-1193 code', 4001],
  ])('cancels without asking wagmi when the wallet rejects the switch with %s', async (_case, code) => {
    mockProviderRequest.mockRejectedValue(Object.assign(new Error('Request denied.'), { code }));
    const { result } = await setup();

    const change = result.current.requestChangeToBlockchain(Blockchain.POLYGON);
    await expect(change).rejects.toBeInstanceOf(UserRejectedError);
    await expect(change).rejects.toHaveProperty('code', 4001);
    expect(mockSwitchChain).not.toHaveBeenCalled();
  });

  it('leaves a switch the wallet rejects without any value to wagmi', async () => {
    mockProviderRequest.mockRejectedValue(undefined);
    mockSwitchChain.mockResolvedValue(undefined);
    const { result } = await setup();
    jest.spyOn(global, 'setTimeout').mockImplementation(((callback: () => void) => {
      callback();
      return 0;
    }) as unknown as typeof setTimeout);

    await expect(result.current.requestChangeToBlockchain(Blockchain.POLYGON)).resolves.toBeUndefined();
    expect(mockSwitchChain).toHaveBeenCalledWith({ id: 'config' }, { chainId: 137, connector });
  });

  it('switches through wagmi when the wallet fails the switch otherwise', async () => {
    mockSwitchChain.mockResolvedValue(undefined);
    const { result } = await setup();
    const timeout = jest.spyOn(global, 'setTimeout').mockImplementation(((callback: () => void) => {
      callback();
      return 0;
    }) as unknown as typeof setTimeout);

    await expect(result.current.requestChangeToBlockchain(Blockchain.POLYGON)).resolves.toBeUndefined();

    expect(mockSwitchChain).toHaveBeenCalledWith({ id: 'config' }, { chainId: 137, connector });
    expect(timeout).toHaveBeenCalledWith(expect.any(Function), 5000);
  });

  // the connector wraps the wallet's answer in UserRejectedRequestError, also when adding the chain failed otherwise
  it.each([
    ['the WalletConnect code', 5000],
    ['the EIP-1193 code', 4001],
  ])('cancels with the code when the wallet rejects the switch with %s', async (_case, code) => {
    mockSwitchChain.mockRejectedValue(
      new UserRejectedRequestError(Object.assign(new Error('Request denied.'), { code })),
    );
    const { result } = await setup();

    const change = result.current.requestChangeToBlockchain(Blockchain.POLYGON);
    await expect(change).rejects.toBeInstanceOf(UserRejectedError);
    await expect(change).rejects.toHaveProperty('code', 4001);
  });

  it('cancels when the wallet rejects the switch without a code, as wagmi recognises it by the message', async () => {
    mockSwitchChain.mockRejectedValue(new UserRejectedRequestError(new Error('User rejected the switch.')));
    const { result } = await setup();

    await expect(result.current.requestChangeToBlockchain(Blockchain.POLYGON)).rejects.toBeInstanceOf(
      UserRejectedError,
    );
  });

  it('fails when the wallet answers the switch with another code, even with a rejection message', async () => {
    const answer = Object.assign(new Error('User rejected methods.'), { code: 5002 });
    mockSwitchChain.mockRejectedValue(new UserRejectedRequestError(answer));
    const { result } = await setup();

    const change = result.current.requestChangeToBlockchain(Blockchain.POLYGON);
    await expect(change).rejects.not.toBeInstanceOf(UserRejectedError);
    await expect(change).rejects.toThrow('User rejected methods.');
  });

  it.each([
    ['without an answer', undefined],
    ['with an answer that is no object', 'failed'],
  ])('fails with a generic message when adding the chain failed %s', async (_case, answer) => {
    const error = new UserRejectedRequestError(new Error('placeholder'));
    Object.defineProperty(error, 'cause', { value: answer });
    mockSwitchChain.mockRejectedValue(error);
    const { result } = await setup();

    const change = result.current.requestChangeToBlockchain(Blockchain.POLYGON);
    await expect(change).rejects.not.toBeInstanceOf(UserRejectedError);
    await expect(change).rejects.toThrow('An unexpected error occurred.');
  });

  it('fails with the answer of the wallet when adding the chain failed', async () => {
    const answer = Object.assign(new Error('Method not supported'), { code: -32601 });
    mockSwitchChain.mockRejectedValue(new UserRejectedRequestError(answer));
    const { result } = await setup();

    const change = result.current.requestChangeToBlockchain(Blockchain.POLYGON);
    await expect(change).rejects.not.toBeInstanceOf(UserRejectedError);
    await expect(change).rejects.toThrow('Method not supported');
  });

  it('fails with the message of another switch failure', async () => {
    mockSwitchChain.mockRejectedValue(Object.assign(new Error('long'), { shortMessage: 'Chain not configured.' }));
    const { result } = await setup();

    await expect(result.current.requestChangeToBlockchain(Blockchain.POLYGON)).rejects.toThrow('Chain not configured.');
  });
});

describe('createTransaction', () => {
  const amount = new BigNumber(1.5);

  const TO = '0x000000000000000000000000000000000000dEaD';
  const GAS = '0x5208';
  const coin = { type: AssetType.COIN, blockchain: Blockchain.POLYGON } as Asset;

  // The connector's client is a real viem client whose transport records what reaches the WalletConnect provider, and
  // the wagmi send runs viem's sendTransaction on it with the chain asserted, as @wagmi/core 3 does.
  function walletRequests(answer: (method: string) => unknown) {
    const requests: { method: string; params?: unknown }[] = [];
    const client = createWalletClient({
      account: ADDRESS,
      transport: custom({
        request: async ({ method, params }: { method: string; params?: unknown }) => {
          requests.push({ method, params });
          return answer(method);
        },
      }),
    });
    mockGetConnectorClient.mockResolvedValue(client);
    mockSendTransaction.mockImplementation((_config, { connector: _connector, chainId, ...rest }) =>
      viemSendTransaction(client, { ...rest, chain: { id: chainId } } as any),
    );
    return { requests, client };
  }

  const answers = (method: string) => {
    if (method === 'eth_estimateGas') return GAS;
    if (method === 'eth_chainId') return '0x89';
    if (method === 'eth_sendTransaction') return '0xhash';
    throw new Error(`unexpected ${method}`);
  };

  it('sends a coin transaction with the gas the estimate returned, as @wagmi/core 2 did', async () => {
    const { requests } = walletRequests(answers);
    const { result } = await setup();

    await expect(result.current.createTransaction(amount, coin, ADDRESS, TO)).resolves.toBe('0xhash');

    const value = numberToHex(parseEther('1.5'));
    expect(mockGetConnectorClient).toHaveBeenCalledWith(
      { id: 'config' },
      { account: ADDRESS, assertChainId: false, chainId: 137, connector },
    );
    expect(requests.map((r) => r.method)).toEqual(['eth_estimateGas', 'eth_chainId', 'eth_sendTransaction']);
    expect((requests[0].params as unknown[])[0]).toEqual(
      expect.objectContaining({ from: ADDRESS, to: TO, value, data: '0x' }),
    );
    expect((requests[2].params as unknown[])[0]).toEqual(
      expect.objectContaining({ from: ADDRESS, to: TO, value, data: '0x', gas: GAS }),
    );
    expect(mockSendTransaction).toHaveBeenCalledWith(
      { id: 'config' },
      { connector, account: ADDRESS, chainId: 137, to: TO, value: parseEther('1.5'), data: '0x', gas: BigInt(GAS) },
    );
  });

  it('switches a wallet that is on another chain and sends with the estimated gas, as @wagmi/core 2 did', async () => {
    let walletChainId = 1;
    const { requests, client } = walletRequests((method) => {
      if (method === 'wallet_switchEthereumChain') {
        walletChainId = 137;
        return null;
      }
      if (method === 'eth_chainId') return numberToHex(walletChainId);
      return answers(method);
    });
    // @wagmi/core 3.6.10 getConnectorClient: with assertChainId (its default) a connection on another chain fails before
    // any request (lines 117-121); without, it gets the connector's provider for the chain (line 146), and the
    // WalletConnect connector's getProvider({ chainId }) switches the wallet to it first
    mockGetConnectorClient.mockImplementation(
      async (_config: unknown, { assertChainId = true, chainId }: { assertChainId?: boolean; chainId: number }) => {
        if (walletChainId !== chainId) {
          if (assertChainId) throw new Error('The current chain of the connector does not match the connection.');
          await (client as any).request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: numberToHex(chainId) }],
          });
        }
        return client;
      },
    );
    const { result } = await setup();

    await expect(result.current.createTransaction(amount, coin, ADDRESS, TO)).resolves.toBe('0xhash');

    expect(requests.map((r) => r.method)).toEqual([
      'wallet_switchEthereumChain',
      'eth_estimateGas',
      'eth_chainId',
      'eth_sendTransaction',
    ]);
    expect(requests[0].params).toEqual([{ chainId: '0x89' }]);
    expect((requests[3].params as unknown[])[0]).toEqual(expect.objectContaining({ gas: GAS }));
  });

  it('keeps the account when the send switches the wallet to a chain the session lists none for', async () => {
    const { state } = walletConnectSession([`eip155:1:${ADDRESS}`]);
    const { client } = walletRequests(answers);
    // getConnectorClient gets the connector's provider for the chain, and the connector switches the wallet there
    mockGetConnectorClient.mockImplementation(async () => {
      await (walletProvider.request as typeof mockProviderRequest)({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0x89' }],
      });
      return client;
    });
    const { result } = await setup();

    await expect(result.current.createTransaction(amount, coin, ADDRESS, TO)).resolves.toBe('0xhash');

    expect(state).toEqual({ chainId: 137, accounts: [ADDRESS], connected: true });
  });

  // what the connector's getProvider({ chainId }) does inside a wagmi action when the wallet is on another chain
  const switchWalletToPolygon = () =>
    (walletProvider.request as typeof mockProviderRequest)({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: '0x89' }],
    });

  it('keeps the account when the coin send itself switches the wallet to a chain the session lists none for', async () => {
    // the wallet is on the chain when the client is fetched, and the user moves it to mainnet before the send
    const { state, walletSwitches } = walletConnectSession([`eip155:1:${ADDRESS}`], { chainId: 137 });
    walletRequests(answers);
    mockSendTransaction.mockImplementation(async () => {
      walletSwitches(1);
      await switchWalletToPolygon();
      return '0xhash';
    });
    const { result } = await setup();

    await expect(result.current.createTransaction(amount, coin, ADDRESS, TO)).resolves.toBe('0xhash');

    expect(state).toEqual({ chainId: 137, accounts: [ADDRESS], connected: true });
  });

  it.each([
    ['the simulation of the transfer', 'simulate'],
    ['the transfer', 'write'],
  ])(
    'keeps the account when %s switches the wallet to a chain the session lists none for',
    async (_case, switching) => {
      // for the transfer, the wallet is on the chain for the simulation, and the user moves it to mainnet before it
      const { state, walletSwitches } = walletConnectSession([`eip155:1:${ADDRESS}`], {
        chainId: switching === 'write' ? 137 : 1,
      });
      const request = { functionName: 'transfer' };
      mockReadContract.mockResolvedValue(6);
      mockSimulateContract.mockImplementation(async () => {
        if (switching === 'simulate') await switchWalletToPolygon();
        return { request };
      });
      mockWriteContract.mockImplementation(async () => {
        if (switching === 'write') {
          walletSwitches(1);
          await switchWalletToPolygon();
        }
        return '0xtokenhash';
      });
      const { result } = await setup();
      const token = { type: AssetType.TOKEN, blockchain: Blockchain.POLYGON, chainId: '0xtoken' } as Asset;

      await expect(result.current.createTransaction(amount, token, ADDRESS, TO)).resolves.toBe('0xtokenhash');

      expect(state).toEqual({ chainId: 137, accounts: [ADDRESS], connected: true });
    },
  );

  it.each([
    ['a coin send', 'coin'],
    ['a token send', 'token'],
  ] as const)(
    'keeps the account when %s switches the wallet and the provider had no emitter on mount',
    async (_case, kind) => {
      const { state, signerEvents } = walletConnectSession([`eip155:1:${ADDRESS}`], { exposeSigner: false });
      const { client } = walletRequests(answers);
      mockGetConnectorClient.mockImplementation(async () => {
        await switchWalletToPolygon();
        return client;
      });
      mockReadContract.mockResolvedValue(6);
      mockSimulateContract.mockImplementation(async () => {
        await switchWalletToPolygon();
        return { request: { functionName: 'transfer' } };
      });
      mockWriteContract.mockResolvedValue('0xtokenhash');
      const { result } = await setup();
      await waitFor(() => expect(mockGetConnection).toHaveBeenCalled());
      expect(signerEvents.emit).toBe(EventEmitter.prototype.emit);
      walletProvider.signer = { events: signerEvents };
      const asset =
        kind === 'coin'
          ? coin
          : ({ type: AssetType.TOKEN, blockchain: Blockchain.POLYGON, chainId: '0xtoken' } as Asset);

      await expect(result.current.createTransaction(amount, asset, ADDRESS, TO)).resolves.toBe(
        kind === 'coin' ? '0xhash' : '0xtokenhash',
      );

      expect(signerEvents.emit).not.toBe(EventEmitter.prototype.emit);
      expect(state).toEqual({ chainId: 137, accounts: [ADDRESS], connected: true });
    },
  );

  describe('when a send has to add the chain and the wallet reports the switch after its answer', () => {
    // runs a send whose first step switches through the connector (getConnectorClient of a coin send, the simulation of
    // a token send), lets the wallet report the switch `reportAfter` ms after its answer to the add (also after the send
    // has ended), and returns the session state at the end
    async function sendAddingTheChain(kind: 'coin' | 'token', reportAfter: number | undefined, switchFailure = 4902) {
      const session = walletConnectSession([`eip155:1:${ADDRESS}`], {
        unknownChains: [137],
        reportAfter,
        switchFailure,
      });
      const { client } = walletRequests(answers);
      mockGetConnectorClient.mockImplementation(async () => {
        await connectorSwitch(137);
        return client;
      });
      mockReadContract.mockResolvedValue(6);
      mockSimulateContract.mockImplementation(async () => {
        await connectorSwitch(137);
        return { request: { functionName: 'transfer' } };
      });
      mockWriteContract.mockResolvedValue('0xtokenhash');
      const { result } = await setup();
      const asset =
        kind === 'coin'
          ? coin
          : ({ type: AssetType.TOKEN, blockchain: Blockchain.POLYGON, chainId: '0xtoken' } as Asset);

      const timers = holdTimers();
      const transaction = result.current.createTransaction(amount, asset, ADDRESS, TO);
      // the send does not wait for the wallet's report: it goes on with the wallet's answer to the add
      await expect(transaction).resolves.toBe(kind === 'coin' ? '0xhash' : '0xtokenhash');
      expect(timers.has(5000)).toBe(false);

      // the report comes in a later task, through the same chain change of the UniversalProvider
      if (reportAfter !== undefined) timers.run(reportAfter);
      return session.state;
    }

    it.each([
      ['a coin send', 0, 'coin'],
      ['a coin send', 50, 'coin'],
      ['a coin send', 2000, 'coin'],
      ['a token send', 0, 'token'],
      ['a token send', 50, 'token'],
      ['a token send', 2000, 'token'],
    ] as const)(
      'keeps %s connected when the wallet reports the switch %d ms after its answer',
      async (_case, after, kind) => {
        await expect(sendAddingTheChain(kind, after)).resolves.toEqual({
          chainId: 137,
          accounts: [ADDRESS],
          connected: true,
        });
      },
    );

    it('keeps a coin send connected when the switch failed with -32603 before the add', async () => {
      await expect(sendAddingTheChain('coin', 50, -32603)).resolves.toEqual({
        chainId: 137,
        accounts: [ADDRESS],
        connected: true,
      });
    });

    it('goes on with the send when the wallet never reports the switch', async () => {
      await expect(sendAddingTheChain('coin', undefined)).resolves.toEqual({
        chainId: 1,
        accounts: [ADDRESS],
        connected: true,
      });
    });
  });

  it('fails a coin send that cannot succeed before the wallet is asked', async () => {
    const { requests } = walletRequests((method) => {
      if (method === 'eth_estimateGas')
        throw Object.assign(new Error('insufficient funds for gas * price + value'), { code: -32000 });
      return answers(method);
    });
    const { result } = await setup();

    await expect(result.current.createTransaction(amount, coin, ADDRESS, TO)).rejects.toThrow(
      'The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.',
    );
    expect(requests.map((r) => r.method)).not.toContain('eth_sendTransaction');
    expect(mockSendTransaction).not.toHaveBeenCalled();
  });

  it('sends a token transfer in the decimals of the token', async () => {
    const request = { functionName: 'transfer' };
    mockReadContract.mockResolvedValue(6);
    mockSimulateContract.mockResolvedValue({ request });
    mockWriteContract.mockResolvedValue('0xtokenhash');
    const { result } = await setup();
    const asset = { type: AssetType.TOKEN, blockchain: Blockchain.ETHEREUM, chainId: '0xtoken' } as Asset;

    await expect(result.current.createTransaction(amount, asset, ADDRESS, '0xto')).resolves.toBe('0xtokenhash');
    expect(mockReadContract).toHaveBeenCalledWith(
      { id: 'config' },
      expect.objectContaining({ address: '0xtoken', functionName: 'decimals', chainId: 1 }),
    );
    expect(mockSimulateContract).toHaveBeenCalledWith(
      { id: 'config' },
      expect.objectContaining({
        address: '0xtoken',
        functionName: 'transfer',
        chainId: 1,
        args: ['0xto', parseUnits('1.5', 6)],
        connector,
      }),
    );
    expect(mockWriteContract).toHaveBeenCalledWith({ id: 'config' }, request);
    // a prepared token transfer had no gas estimate of its own in @wagmi/core 2 either, so none is added here
    expect(mockGetConnectorClient).not.toHaveBeenCalled();
  });

  it('cancels with code 4001 when the user rejects the transaction, which keeps the user on the form', async () => {
    walletRequests(answers);
    mockSendTransaction.mockRejectedValue(new UserRejectedRequestError(new Error('User rejected.')));
    const { result } = await setup();
    const asset = { type: AssetType.COIN, blockchain: Blockchain.ETHEREUM } as Asset;

    const transaction = result.current.createTransaction(amount, asset, ADDRESS, TO);
    await expect(transaction).rejects.toBeInstanceOf(UserRejectedError);
    await expect(transaction).rejects.toHaveProperty('code', 4001);
  });

  it('fails with the short message of another failure', async () => {
    mockReadContract.mockRejectedValue(Object.assign(new Error('long'), { shortMessage: 'Contract not found.' }));
    const { result } = await setup();
    const asset = { type: AssetType.TOKEN, blockchain: Blockchain.ETHEREUM, chainId: '0xtoken' } as Asset;

    await expect(result.current.createTransaction(amount, asset, ADDRESS, '0xto')).rejects.toThrow(
      'Contract not found.',
    );
  });

  // wagmi's WalletConnect connector wraps every failed switch in UserRejectedRequestError (connectors 8.2.5
  // src/walletConnect.ts lines 363-405); its cause is the wallet's own answer
  const failedSwitch = (message: string, code?: number) =>
    new UserRejectedRequestError(Object.assign(new Error(message), code === undefined ? {} : { code }));
  const token = { type: AssetType.TOKEN, blockchain: Blockchain.POLYGON, chainId: '0xtoken' } as Asset;

  it('fails a coin send whose chain switch failed without a cancel, instead of ending it silently', async () => {
    mockGetConnectorClient.mockRejectedValue(failedSwitch('Internal JSON-RPC error.', -32603));
    const { result } = await setup();

    const transaction = result.current.createTransaction(amount, coin, ADDRESS, TO);
    await expect(transaction).rejects.toThrow('Internal JSON-RPC error.');
    await expect(transaction).rejects.not.toBeInstanceOf(UserRejectedError);
    expect(mockSendTransaction).not.toHaveBeenCalled();
  });

  it('fails a token send whose session does not allow the switch, instead of ending it silently', async () => {
    const message =
      "Failed to switch to chain 'eip155:137'. The chain is not approved or the wallet does not support 'wallet_switchEthereumChain' method.";
    mockReadContract.mockResolvedValue(6);
    mockSimulateContract.mockRejectedValue(failedSwitch(message));
    const { result } = await setup();

    const transaction = result.current.createTransaction(amount, token, ADDRESS, TO);
    await expect(transaction).rejects.toThrow(message);
    await expect(transaction).rejects.not.toBeInstanceOf(UserRejectedError);
    expect(mockWriteContract).not.toHaveBeenCalled();
  });

  it.each([
    ['a coin send', 4001],
    ['a token send', 5000],
  ])('cancels %s whose switch the user rejected in the wallet (code %s)', async (kind, code) => {
    const rejected = failedSwitch('User rejected the request.', code);
    mockGetConnectorClient.mockRejectedValue(rejected);
    mockReadContract.mockResolvedValue(6);
    mockSimulateContract.mockRejectedValue(rejected);
    const { result } = await setup();

    const transaction = result.current.createTransaction(amount, kind === 'a coin send' ? coin : token, ADDRESS, TO);
    await expect(transaction).rejects.toBeInstanceOf(UserRejectedError);
    await expect(transaction).rejects.toHaveProperty('code', 4001);
  });
});

// Without a WalletConnect session (ended in the wallet, expired, or not restored after a reload) while the DFX login is
// still valid, @wagmi/core 3 fails before the wallet is asked with other errors than develop had; the app keeps
// develop's outcome per path.
describe('without a WalletConnect session', () => {
  const amount = new BigNumber(1.5);
  const TO = '0x000000000000000000000000000000000000dEaD';
  // what @wagmi/core 3.6.10 getConnectorClient answers then: it checks the account before it asks the provider
  const accountNotFound = new Error(`Account "${ADDRESS}" not found for connector "WalletConnect".`);

  beforeEach(() => {
    delete walletProvider.session;
  });

  it('ends a signature as a cancel (code 4001), as on develop', async () => {
    mockSignMessage.mockRejectedValue(accountNotFound);
    const { result } = await setup();

    const signature = result.current.signMessage('message', ADDRESS, Blockchain.ETHEREUM);
    await expect(signature).rejects.toBeInstanceOf(UserRejectedError);
    await expect(signature).rejects.toHaveProperty('code', 4001);
    expect(mockSignMessage).not.toHaveBeenCalled();
  });

  it('ends a coin send as a cancel (code 4001), as on develop', async () => {
    mockGetConnectorClient.mockRejectedValue(accountNotFound);
    const { result } = await setup();
    const coin = { type: AssetType.COIN, blockchain: Blockchain.POLYGON } as Asset;

    const transaction = result.current.createTransaction(amount, coin, ADDRESS, TO);
    await expect(transaction).rejects.toBeInstanceOf(UserRejectedError);
    await expect(transaction).rejects.toHaveProperty('code', 4001);
    expect(mockGetConnectorClient).not.toHaveBeenCalled();
  });

  it('fails a token send with an ordinary error that says what happened, as on develop (no cancel)', async () => {
    mockReadContract.mockResolvedValue(6);
    // the connector's switch without a session: 'Please call connect() before request()', wrapped as a rejection
    mockSimulateContract.mockRejectedValue(
      new UserRejectedRequestError(new Error('Please call connect() before request()')),
    );
    const { result } = await setup();
    const token = { type: AssetType.TOKEN, blockchain: Blockchain.POLYGON, chainId: '0xtoken' } as Asset;

    const transaction = result.current.createTransaction(amount, token, ADDRESS, TO);
    await expect(transaction).rejects.toThrow('The WalletConnect session has ended. Please connect your wallet again.');
    await expect(transaction).rejects.not.toBeInstanceOf(UserRejectedError);
    expect(mockSimulateContract).not.toHaveBeenCalled();
  });
});

// The provider still holds a session, but wagmi holds no connection with an account for the connector: the connector
// disconnected on an empty account list (sent by the wallet, or after a switch the app did not start) or was not
// reconnected after a reload. The connector has removed its chainChanged listener then (connectors 8.2.5
// dist/esm/walletConnect.js lines 223-246), so its switch inside a send waits for an event that never comes, and a
// signature fails with 'Account not found'. The app ends each path as without a session.
describe('with a WalletConnect session but without a connection', () => {
  const amount = new BigNumber(1.5);
  const TO = '0x000000000000000000000000000000000000dEaD';
  // the real step never settles then; the mock fails with this instead, so a test without the check ends at once
  const waitsForever = new Error('the connector waits for a chainChanged event that never comes');

  const states: [string, () => void][] = [
    [
      'the wallet sent an empty account list',
      () => {
        const { state, signerEvents } = walletConnectSession([`eip155:1:${ADDRESS}`]);
        signerEvents.emit('accountsChanged', []);
        expect(state.connected).toBe(false);
      },
    ],
    ['the connection was not restored after a reload', () => mockGetConnections.mockReturnValue([])],
    [
      'only another connector is connected',
      () => mockGetConnections.mockReturnValue([{ connector: { uid: 'injected' }, accounts: [ADDRESS], chainId: 1 }]),
    ],
    [
      'the connection has no account',
      () => mockGetConnections.mockReturnValue([{ connector, accounts: [], chainId: 1 }]),
    ],
  ];

  it.each(states)('ends a signature as a cancel (code 4001) when %s', async (_state, enter) => {
    enter();
    mockSignMessage.mockRejectedValue(new Error(`Account "${ADDRESS}" not found for connector "WalletConnect".`));
    const { result } = await setup();

    const signature = result.current.signMessage('message', ADDRESS, Blockchain.ETHEREUM);
    await expect(signature).rejects.toBeInstanceOf(UserRejectedError);
    await expect(signature).rejects.toHaveProperty('code', 4001);
    expect(mockSignMessage).not.toHaveBeenCalled();
  });

  it.each(states)('ends a coin send as a cancel (code 4001) instead of waiting when %s', async (_state, enter) => {
    enter();
    mockGetConnectorClient.mockRejectedValue(waitsForever);
    const { result } = await setup();
    const coin = { type: AssetType.COIN, blockchain: Blockchain.POLYGON } as Asset;

    const transaction = result.current.createTransaction(amount, coin, ADDRESS, TO);
    await expect(transaction).rejects.toBeInstanceOf(UserRejectedError);
    await expect(transaction).rejects.toHaveProperty('code', 4001);
    expect(mockGetConnectorClient).not.toHaveBeenCalled();
  });

  it.each(states)('fails a token send with an ordinary error instead of waiting when %s', async (_state, enter) => {
    enter();
    mockReadContract.mockResolvedValue(6);
    mockSimulateContract.mockRejectedValue(waitsForever);
    const { result } = await setup();
    const token = { type: AssetType.TOKEN, blockchain: Blockchain.POLYGON, chainId: '0xtoken' } as Asset;

    const transaction = result.current.createTransaction(amount, token, ADDRESS, TO);
    await expect(transaction).rejects.toThrow('The WalletConnect session has ended. Please connect your wallet again.');
    await expect(transaction).rejects.not.toBeInstanceOf(UserRejectedError);
    expect(mockSimulateContract).not.toHaveBeenCalled();
  });
});

// After a reload, @wagmi/core 3.6.10 starts with the connections saved by the previous page load, under that load's
// connector uid, and its reconnect (status 'reconnecting', or 'connecting' without a saved current connection) adds the
// connector's own connection only after the provider has started and the connector has reconnected
// (actions/reconnect.ts). A signature or a send started in that window waits for the reconnect.
describe('while wagmi reconnects a restored session', () => {
  const amount = new BigNumber(1.5);
  const TO = '0x000000000000000000000000000000000000dEaD';
  const coin = { type: AssetType.COIN, blockchain: Blockchain.POLYGON } as Asset;
  const token = { type: AssetType.TOKEN, blockchain: Blockchain.POLYGON, chainId: '0xtoken' } as Asset;
  const stale = {
    connector: { id: 'walletConnect', uid: 'uid-of-the-previous-page-load' },
    accounts: [ADDRESS],
    chainId: 1,
  };
  const ended = 'The WalletConnect session has ended. Please connect your wallet again.';

  // wagmi's state with its watchers: `update` sets it and tells every watcher, as config.subscribe does
  function restoredSession(status: 'reconnecting' | 'connecting') {
    const wagmi = { status: status as string, connections: [stale] as unknown[] };
    const watchers = new Set<(connection: { status: string }) => void>();
    mockGetConnection.mockImplementation(() => ({
      status: wagmi.status,
      isDisconnected: wagmi.status === 'disconnected',
      chainId: 1,
    }));
    mockGetConnections.mockImplementation(() => wagmi.connections);
    mockWatchConnection.mockImplementation(
      (_config: unknown, { onChange }: { onChange: (connection: { status: string }) => void }) => {
        watchers.add(onChange);
        return () => watchers.delete(onChange);
      },
    );
    const update = (next: string, connections: unknown[]) => {
      wagmi.status = next;
      wagmi.connections = connections;
      watchers.forEach((onChange) => onChange({ status: next }));
    };

    return {
      watchers,
      // the connector has reconnected: wagmi adds its connection next to the stale one, then reports connected
      reconnected: () => {
        update(wagmi.status, [stale, { connector, accounts: [ADDRESS], chainId: 1 }]);
        update('connected', wagmi.connections);
      },
      // the connector could not reconnect: wagmi drops every connection
      failed: () => update('disconnected', []),
    };
  }

  // the steps of a send, with a viem client whose transport answers the gas estimate
  function sendSteps() {
    const client = createWalletClient({
      account: ADDRESS,
      transport: custom({
        request: async ({ method }: { method: string }) => {
          if (method === 'eth_estimateGas') return '0x5208';
          throw new Error(`unexpected ${method}`);
        },
      }),
    });
    mockGetConnectorClient.mockResolvedValue(client);
    mockSendTransaction.mockResolvedValue('0xhash');
    mockReadContract.mockResolvedValue(6);
    mockSimulateContract.mockResolvedValue({ request: { functionName: 'transfer' } });
    mockWriteContract.mockResolvedValue('0xtokenhash');
    mockSignMessage.mockResolvedValue('0xsignature');
  }

  type Hook = ReturnType<typeof useWalletConnect>;
  // each call with its answer, the first step that needs the connection, and how it ends without one
  const calls: [string, (hook: Hook) => Promise<string>, string, jest.Mock, 'cancel' | 'error'][] = [
    [
      'a signature',
      (hook) => hook.signMessage('message', ADDRESS, Blockchain.ETHEREUM),
      '0xsignature',
      mockSignMessage,
      'cancel',
    ],
    [
      'a coin send',
      (hook) => hook.createTransaction(amount, coin, ADDRESS, TO),
      '0xhash',
      mockGetConnectorClient,
      'cancel',
    ],
    [
      'a token send',
      (hook) => hook.createTransaction(amount, token, ADDRESS, TO),
      '0xtokenhash',
      mockSimulateContract,
      'error',
    ],
  ];

  async function expectEndedWithoutConnection(pending: Promise<string>, outcome: 'cancel' | 'error') {
    if (outcome === 'cancel') {
      await expect(pending).rejects.toBeInstanceOf(UserRejectedError);
      await expect(pending).rejects.toHaveProperty('code', 4001);
    } else {
      await expect(pending).rejects.toThrow(ended);
      await expect(pending).rejects.not.toBeInstanceOf(UserRejectedError);
    }
  }

  it.each(
    calls.flatMap(([name, call, answer, step]) =>
      (['reconnecting', 'connecting'] as const).map((status) => [name, status, call, answer, step] as const),
    ),
  )('goes on with %s once wagmi has ended %s', async (_name, status, call, answer, step) => {
    const session = restoredSession(status);
    sendSteps();
    const { result } = await setup();
    const timers = holdTimers();

    const pending = call(result.current);
    await settle(() => session.watchers.size === 1);
    expect(step).not.toHaveBeenCalled();

    session.reconnected();
    await expect(pending).resolves.toBe(answer);
    // the watcher and the time limit end with the wait
    expect(session.watchers.size).toBe(0);
    expect(timers.has(10000)).toBe(false);
  });

  it.each(calls)('ends %s as without a connection when the reconnect fails', async (_name, call, _a, step, outcome) => {
    const session = restoredSession('reconnecting');
    sendSteps();
    const { result } = await setup();

    const pending = call(result.current);
    await settle(() => session.watchers.size === 1);
    session.failed();

    await expectEndedWithoutConnection(pending, outcome);
    expect(step).not.toHaveBeenCalled();
    expect(session.watchers.size).toBe(0);
  });

  it.each(calls)(
    'ends %s as without a connection after 10 s of a reconnect that does not end',
    async (_name, call, _a, step, outcome) => {
      const session = restoredSession('reconnecting');
      sendSteps();
      const { result } = await setup();
      const timers = holdTimers();

      const pending = call(result.current);
      await settle(() => timers.has(10000));
      timers.run(10000);

      await expectEndedWithoutConnection(pending, outcome);
      expect(step).not.toHaveBeenCalled();
      expect(session.watchers.size).toBe(0);
    },
  );

  it('does not wait for a reconnect without a session', async () => {
    restoredSession('reconnecting');
    delete walletProvider.session;
    const { result } = await setup();

    await expectEndedWithoutConnection(result.current.signMessage('message', ADDRESS, Blockchain.ETHEREUM), 'cancel');
    expect(mockWatchConnection).not.toHaveBeenCalled();
  });
});
