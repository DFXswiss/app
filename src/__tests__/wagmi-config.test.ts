// The wagmi configuration of the WalletConnect wallet: its chains, the WalletConnect connector, which comes from its
// own subpath, and one transport per chain on the default RPC of the chain. The config is built once when the module
// loads, so the mocks record their calls in plain lists (the mocks of jest.fn are reset before each test).

jest.mock(
  '@wagmi/connectors/walletConnect',
  () => {
    const calls: unknown[] = [];
    return { calls, walletConnect: (parameters: unknown) => (calls.push(parameters), { id: 'walletConnect' }) };
  },
  { virtual: true },
);

jest.mock('@wagmi/core', () => {
  const configs: unknown[] = [];
  const transports: unknown[][] = [];
  return {
    configs,
    transports,
    createConfig: (parameters: unknown) => (configs.push(parameters), parameters),
    http: (...args: unknown[]) => (transports.push(args), 'default transport'),
  };
});

jest.mock(
  '@wagmi/core/chains',
  () => ({
    mainnet: { id: 1 },
    bsc: { id: 56 },
    arbitrum: { id: 42161 },
    optimism: { id: 10 },
    polygon: { id: 137 },
    base: { id: 8453 },
  }),
  { virtual: true },
);

import { config, WALLET_CONNECT_PROJECT_ID } from '../wagmi.config';

const connectorCalls: unknown[] = jest.requireMock('@wagmi/connectors/walletConnect').calls;
const { configs, transports: transportCalls } = jest.requireMock('@wagmi/core') as {
  configs: unknown[];
  transports: unknown[][];
};

describe('wagmi config', () => {
  const CHAIN_IDS = [1, 56, 42161, 10, 137, 8453, 4114, 5115];

  it('configures the supported chains, Citrea and Citrea Testnet included', () => {
    const { chains } = config as unknown as { chains: { id: number }[] };

    expect(configs).toEqual([config]);
    expect(chains.map((chain) => chain.id)).toEqual(CHAIN_IDS);
    expect(chains[6]).toEqual({
      id: 4114,
      name: 'Citrea',
      nativeCurrency: { decimals: 18, name: 'cBTC', symbol: 'cBTC' },
      rpcUrls: { default: { http: ['https://rpc.citreascan.com'] } },
      blockExplorers: { default: { name: 'Citrea Explorer', url: 'https://citreascan.com' } },
      testnet: false,
    });
    expect(chains[7]).toEqual({
      id: 5115,
      name: 'Citrea Testnet',
      nativeCurrency: { decimals: 18, name: 'cBTC', symbol: 'cBTC' },
      rpcUrls: { default: { http: ['https://rpc.testnet.citreascan.com'] } },
      blockExplorers: { default: { name: 'Citrea Explorer', url: 'https://testnet.citreascan.com' } },
      testnet: true,
    });
  });

  it('uses only the WalletConnect connector, with the project id, the page metadata and no QR modal', () => {
    const { connectors } = config as unknown as { connectors: unknown[] };

    expect(connectorCalls).toEqual([
      {
        projectId: WALLET_CONNECT_PROJECT_ID,
        metadata: {
          name: document.title,
          description: 'Buy and sell crypto.',
          url: window.location.origin,
          icons: [`${window.location.origin}/favicon.ico`],
        },
        showQrModal: false,
      },
    ]);
    expect(connectors).toEqual([{ id: 'walletConnect' }]);
    expect(WALLET_CONNECT_PROJECT_ID).toBe('8c8a3a14d25438a1e1b8f4d91d8d2674');
  });

  it('gives every chain a transport on the default RPC of the chain', () => {
    const { transports } = config as unknown as { transports: Record<number, unknown> };

    expect(
      Object.keys(transports)
        .map(Number)
        .sort((a, b) => a - b),
    ).toEqual([...CHAIN_IDS].sort((a, b) => a - b));
    expect(Object.values(transports)).toEqual(CHAIN_IDS.map(() => 'default transport'));
    // no URL: each transport uses the RPC that viem defines for its chain
    expect(transportCalls).toEqual(CHAIN_IDS.map(() => []));
  });
});
