// The EVM view of the Receive page (passkey-evm-receive.tsx): the networks wallet-api reports as on, the choice among
// several of them, the one address for each, and the warning that names every network it receives on.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

import { WALLET_EVM_NETWORK_IDS, walletNetworkAvailability, type WalletEvmNetworkId } from '@dfx.swiss/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  EVM_NETWORK_NAMES,
  EVM_REGISTRATION_FAILED,
  evmNetworksOf,
  evmSimulated,
  PasskeyEvmReceive,
} from '../components/home/wallet/passkey-evm-receive';
import { ADDRESS_LOADING, CHOOSE_RECEIVE } from '../components/home/wallet/passkey-network-receive';

const ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const writeText = jest.fn();
const onRegister = jest.fn();
const configuredApi = process.env.REACT_APP_API_URL;

// The page of these tests is localhost, where the API decides the environment (walletEnvForHost): Production here.
beforeEach(() => {
  process.env.REACT_APP_API_URL = 'https://api.dfx.swiss';
  onRegister.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});
afterAll(() => {
  if (configuredApi === undefined) delete process.env.REACT_APP_API_URL;
  else process.env.REACT_APP_API_URL = configuredApi;
});

function show(networks: readonly WalletEvmNetworkId[], patch: Partial<Parameters<typeof PasskeyEvmReceive>[0]> = {}) {
  return render(
    <PasskeyEvmReceive
      networks={networks}
      registration="confirmed"
      onRegister={onRegister}
      read={() => ADDRESS}
      dfxUnreachable={false}
      {...patch}
    />,
  );
}

const choice = () => screen.getByRole('group', { name: 'EVM network' });
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));
const warning = () => screen.getByRole('note').textContent;

describe('evmNetworksOf', () => {
  const policy = (networks?: Record<string, unknown>) => walletNetworkAvailability({ networks } as never);

  it('names the EVM networks that are on, in the order of the registry, and no other network', () => {
    expect(
      evmNetworksOf(policy({ Base: true, Polygon: false, Ethereum: true, Bitcoin: true, Arbitrum: 'true' })),
    ).toEqual(['Ethereum', 'Base']);
  });

  it('names none where wallet-api names none or has them off', () => {
    expect(evmNetworksOf(policy())).toEqual([]);
    expect(evmNetworksOf(policy({ Bitcoin: true, Ethereum: false }))).toEqual([]);
  });
});

describe('PasskeyEvmReceive', () => {
  it('asks for the network first and shows no address before the choice', () => {
    show(WALLET_EVM_NETWORK_IDS);
    expect(screen.getByTestId('passkey-network-hint')).toHaveTextContent(CHOOSE_RECEIVE);
    expect(
      within(choice())
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Ethereum', 'BNB Smart Chain', 'Polygon', 'Arbitrum', 'Optimism', 'Base']);
    expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it.each(WALLET_EVM_NETWORK_IDS)(
    'shows the address for %s with the warning that names every network',
    async (network) => {
      show(WALLET_EVM_NETWORK_IDS);
      await press(EVM_NETWORK_NAMES[network]);
      expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent(EVM_NETWORK_NAMES[network]);
      expect(screen.getByTestId('passkey-deposit-network')).toHaveAttribute('data-network', network);
      expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', ADDRESS);
      expect(warning()).toBe(
        'This address receives on: Ethereum, BNB Smart Chain, Polygon, Arbitrum, Optimism, Base. Assets on other networks and assets DFX does not list do not show in this wallet.',
      );
      await press('Copy');
      expect(writeText).toHaveBeenCalledWith(ADDRESS);
    },
  );

  it('changes the network again, with the focus on what replaced the button that was pressed', async () => {
    show(['Ethereum', 'Base']);
    await press('Base');
    expect(screen.queryByRole('group', { name: 'EVM network' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Change network' })).toHaveFocus();
    await press('Change network');
    expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
    expect(within(choice()).getByRole('button', { name: 'Base' })).toHaveFocus();
    await press('Ethereum');
    expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Ethereum');
    expect(warning()).toContain('Ethereum, Base.');
  });

  it('opens the address of a sole network at once, named and with its warning, without a choice', () => {
    show(['Ethereum']);
    expect(screen.queryByRole('group', { name: 'EVM network' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change network' })).toBeNull();
    expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Ethereum');
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', ADDRESS);
    expect(warning()).toContain('receives on: Ethereum. ');
  });

  it('shows no warning without an address, and reads it again on Try again', async () => {
    const read = jest
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('locked');
      })
      .mockReturnValue(ADDRESS);
    show(['Ethereum'], { read });
    expect(screen.getByTestId('passkey-deposit-error')).toBeInTheDocument();
    expect(screen.queryByRole('note')).toBeNull();
    await press('Try again');
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', ADDRESS);
    expect(screen.getByRole('note')).toBeInTheDocument();
  });

  it.each(['https://dev.api.dfx.swiss', 'https://stg.api.dfx.swiss', undefined])(
    'says outside Production (API %s) that the networks are simulated and warns against real funds',
    (api) => {
      if (api === undefined) delete process.env.REACT_APP_API_URL;
      else process.env.REACT_APP_API_URL = api;
      expect(evmSimulated()).toBe(true);
      show(['Ethereum']);
      expect(warning()).toBe(
        'Test environment with simulated networks: Ethereum. Only test coins without value arrive at this address. Do not send real funds to it.',
      );
      expect(screen.getByRole('note')).toHaveAttribute('data-simulated', 'true');
    },
  );

  it('keeps the wording of the real networks in Production', () => {
    expect(evmSimulated()).toBe(false);
    show(['Ethereum']);
    expect(warning()).not.toMatch(/simulated|test/i);
    expect(screen.getByRole('note')).toHaveAttribute('data-simulated', 'false');
  });

  it('waits without the address and its warning until the registration is confirmed', () => {
    const read = jest.fn(() => ADDRESS);
    show(['Ethereum'], { registration: 'waiting', read });
    expect(screen.getByText(ADDRESS_LOADING)).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
    expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    expect(screen.queryByRole('note')).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('says that the registration failed and tries it again, without the address', async () => {
    const read = jest.fn(() => ADDRESS);
    show(['Ethereum'], { registration: 'failed', read });
    expect(screen.getByTestId('passkey-deposit-error')).toHaveTextContent(EVM_REGISTRATION_FAILED);
    expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
    expect(screen.queryByRole('note')).toBeNull();
    expect(read).not.toHaveBeenCalled();
    await press('Try again');
    expect(onRegister).toHaveBeenCalledTimes(1);
  });

  it('says that DFX could not be reached', () => {
    show(['Ethereum'], { dfxUnreachable: true });
    expect(screen.getByTestId('passkey-receive-dfx')).toBeInTheDocument();
  });
});
