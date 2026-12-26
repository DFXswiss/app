// The Trezor connect screen with Trezor Connect 10: the real connect component, connect base and Trezor hook run; only
// Trezor Connect below the hook is replaced, answering the way Connect 10 does (`{ success: false, error }` without
// `payload` for a failure). A closed Trezor Suite popup or Suite ends like a cancel, every other failure is shown and
// reported, and a failed address load ends its spinner.

const mockReportClientError = jest.fn();
const mockLogin = jest.fn();
const mockLogout = jest.fn();
const mockSwitchBlockchain = jest.fn();
const mockOnLogin = jest.fn();
const mockOnCancel = jest.fn();
const mockOnSwitch = jest.fn();
const mockGetAddress = jest.fn();
const mockEthereumGetAddress = jest.fn();
const mockSignMessage = jest.fn();
const mockEthereumSignMessage = jest.fn();
let mockActiveWallet: string | undefined;
let mockSession: { address: string } | undefined;
// a live DFX session (isLoggedIn): a sign-in outside connect then replaces it (SEC-275)
let mockIsLoggedIn = false;

jest.mock('@trezor/connect-web', () => ({
  __esModule: true,
  default: {
    init: () => Promise.resolve(),
    cancel: () => undefined,
    getAddress: (...args: unknown[]) => mockGetAddress(...args),
    ethereumGetAddress: (...args: unknown[]) => mockEthereumGetAddress(...args),
    signMessage: (...args: unknown[]) => mockSignMessage(...args),
    ethereumSignMessage: (...args: unknown[]) => mockEthereumSignMessage(...args),
  },
}));

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  useAuthContext: () => ({ session: mockSession }),
  useSessionContext: () => ({ logout: mockLogout, isLoggedIn: mockIsLoggedIn }),
  useUserContext: () => ({ user: undefined }),
}));

jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useController } = require('react-hook-form');
  const FormControl = React.createContext(null);

  // A select over the items of the dropdown, labelled like it; the value is the index of the chosen item.
  function StyledDropdown({
    name,
    label,
    items,
    labelFunc,
    descriptionFunc,
    disabled,
  }: {
    name: string;
    label: string;
    items: unknown[];
    labelFunc: (item: unknown) => string;
    descriptionFunc?: (item: unknown) => string;
    disabled?: boolean;
  }) {
    const { field } = useController({ name, control: React.useContext(FormControl) });
    const index = items.findIndex((item) => JSON.stringify(item) === JSON.stringify(field.value));

    return (
      <select
        aria-label={label}
        disabled={disabled}
        value={index < 0 ? '' : String(index)}
        onChange={(e) => field.onChange(e.target.value === '' ? undefined : items[Number(e.target.value)])}
      >
        <option value="">-</option>
        {items.map((item, i) => (
          <option key={i} value={String(i)}>
            {labelFunc(item) + (descriptionFunc ? ` (${descriptionFunc(item)})` : '')}
          </option>
        ))}
      </select>
    );
  }

  return {
    Form: ({ control, children }: { control: unknown; children: React.ReactNode }) => (
      <FormControl.Provider value={control}>
        <form>{children}</form>
      </FormControl.Provider>
    ),
    SpinnerSize: { LG: 'lg' },
    // the button stays clickable when disabled, so a test can show that a click then does nothing
    StyledButton: ({
      label,
      onClick,
      disabled,
      isLoading,
    }: {
      label: string;
      onClick: () => void;
      disabled?: boolean;
      isLoading?: boolean;
    }) => (
      <button type="button" onClick={onClick} data-disabled={disabled ? 'true' : 'false'}>
        {label + (isLoading ? ' (loading)' : '')}
      </button>
    ),
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
    StyledButtonWidth: { MIN: 'min' },
    StyledDropdown,
    StyledLoadingSpinner: () => <span>spinner</span>,
    StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  };
});

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, params?: Record<string, string>) =>
      key.replace(/{{(\w+)}}/g, (_m, p: string) => params?.[p] ?? p),
    // Trezor Connect is initialized already
    get: () => true,
    put: () => undefined,
  }),
}));

jest.mock('../contexts/wallet.context', () => {
  const WalletBlockchains: Record<string, string[]> = {
    TrezorBtc: ['Bitcoin'],
    TrezorEth: ['Ethereum', 'Arbitrum', 'Optimism', 'Polygon'],
  };

  return {
    WalletType: { TREZOR_BTC: 'TrezorBtc', TREZOR_ETH: 'TrezorEth' },
    WalletBlockchains,
    supportsBlockchain: (wallet: string, blockchain: string) => WalletBlockchains[wallet]?.includes(blockchain),
    useWalletContext: () => ({
      login: mockLogin,
      switchBlockchain: mockSwitchBlockchain,
      activeWallet: mockActiveWallet,
    }),
  };
});

jest.mock('../hooks/blockchain.hook', () => ({ useBlockchain: () => ({ toString: (b: string) => `${b} chain` }) }));

jest.mock('../components/home/sign-hint', () => ({ SignHint: () => <span>sign hint</span> }));

jest.mock('src/util/client-error', () => ({
  ...jest.requireActual('src/util/client-error'),
  reportClientError: (...args: unknown[]) => mockReportClientError(...args),
}));

import { Blockchain } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import ConnectTrezor from '../components/home/wallet/connect-trezor';
import { WalletType } from '../contexts/wallet.context';
import { FeatureFlags } from '../config/feature-flags';

// These cases pin the login arguments of the earlier path; connect-base.test.tsx covers the bounded path of the switch
// walletLoginResilience, which hands the login its steps as one more argument.
const resilience = FeatureFlags.walletLoginResilience;
beforeAll(() => {
  FeatureFlags.walletLoginResilience = false;
});
afterAll(() => {
  FeatureFlags.walletLoginResilience = resilience;
});

// The answer of Trezor Connect 10 when the user closes the Suite Web popup or Suite (connect-web popup/abstract.js).
const popupClosed = { success: false, error: { message: 'Popup closed', code: 'Method_Interrupted' } };
const deviceDisconnected = { success: false, error: { message: 'Device disconnected', code: 'Device_Disconnected' } };
const addresses = (prefix: string, count: number) => ({
  success: true,
  payload: Array.from({ length: count }, (_, i) => ({ address: `${prefix}-${i}` })),
});

async function renderConnect(
  wallet: WalletType = WalletType.TREZOR_BTC,
  blockchain: Blockchain = Blockchain.BITCOIN,
  isConnect = false,
) {
  render(
    <MemoryRouter initialEntries={['/login']}>
      <ConnectTrezor
        rootRef={createRef<HTMLDivElement>()}
        wallet={wallet as WalletType.TREZOR_BTC}
        blockchain={blockchain}
        isConnect={isConnect}
        onLogin={mockOnLogin}
        onCancel={mockOnCancel}
        onSwitch={mockOnSwitch}
      />
    </MemoryRouter>,
  );

  // the connect base asks whether Trezor Connect is supported before it shows the content
  await act(async () => undefined);
}

const continueButton = () => screen.getByRole('button', { name: /^Continue in Trezor Suite/ });
const loadMoreButton = () => screen.getByRole('button', { name: /^Load more addresses/ });
const dropdown = (label: string) => screen.getByRole('combobox', { name: label }) as HTMLSelectElement;

async function click(button: HTMLElement) {
  await act(async () => {
    fireEvent.click(button);
  });
}

async function choose(label: string, index: number) {
  await act(async () => {
    fireEvent.change(dropdown(label), { target: { value: String(index) } });
  });
}

async function expectNoErrorReported() {
  // the report runs in an effect after the error is rendered, so give it the chance to happen
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByText('Connection failed!')).not.toBeInTheDocument();
  expect(mockReportClientError).not.toHaveBeenCalled();
}

async function connectWithFirstAddress() {
  mockGetAddress.mockResolvedValueOnce({ success: true, payload: { address: 'bc1q-first' } });
  await renderConnect();
  await click(continueButton());
  await screen.findByRole('combobox', { name: 'Address index' });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockActiveWallet = undefined;
  mockSession = undefined;
  mockIsLoggedIn = false;
  mockLogout.mockResolvedValue(undefined);
  // the login asks for the signature right away, as the wallet context does after fetching the sign message
  mockLogin.mockImplementation(
    (_wallet: string, address: string, _chain: string, onSign: (a: string, m: string) => Promise<string>) =>
      onSign(address, 'sign this'),
  );
});

describe('ConnectTrezor instructions', () => {
  it('describes the connection through Trezor Suite', async () => {
    await renderConnect();

    expect(screen.getByText('Connect your Trezor with your computer')).toBeInTheDocument();
    expect(screen.getByText('Click on "Continue in Trezor Suite"')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Follow the steps in Trezor Suite (desktop app, or Suite Web in a Chromium browser such as Chrome)',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Confirm "Sign message" on your Trezor')).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveAttribute('src', 'https://dfx.swiss/images/app/trezorready_en.jpg');
    expect(continueButton()).toHaveTextContent('Continue in Trezor Suite');
    expect(screen.queryByText(/Trezor Connect/)).not.toBeInTheDocument();

    const chains = dropdown('Blockchain');
    expect([...chains.options].map((o) => o.text)).toEqual([
      '-',
      'Bitcoin chain',
      'Ethereum chain',
      'Arbitrum chain',
      'Optimism chain',
      'Polygon chain',
    ]);
    expect(chains.value).toBe('0');
  });

  it('preselects the blockchain the screen was opened for', async () => {
    await renderConnect(WalletType.TREZOR_ETH, 'Polygon' as Blockchain);

    expect(dropdown('Blockchain').value).toBe('4');
  });

  it('preselects Ethereum for the Ethereum Trezor without a supported blockchain and connects there', async () => {
    mockEthereumGetAddress.mockResolvedValue({ success: true, payload: { address: '0xfirst' } });
    await renderConnect(WalletType.TREZOR_ETH, 'Solana' as Blockchain);

    expect(dropdown('Blockchain').value).toBe('1');

    await click(continueButton());

    expect(await screen.findByRole('combobox', { name: 'Address index' })).toBeInTheDocument();
    expect(mockEthereumGetAddress).toHaveBeenCalledWith({ path: "m/44'/60'/0'/0/0", showOnTrezor: false });
    // Ethereum has no address types
    expect(screen.queryByRole('combobox', { name: 'Address type' })).not.toBeInTheDocument();
  });

  it('preselects Bitcoin for the Bitcoin Trezor without a supported blockchain', async () => {
    await renderConnect(WalletType.TREZOR_BTC, 'Solana' as Blockchain);

    expect(dropdown('Blockchain').value).toBe('0');
  });

  it('signs in on the EVM chain chosen in the dropdown, not the one the screen was opened for', async () => {
    mockEthereumGetAddress.mockResolvedValue({ success: true, payload: { address: '0xfirst' } });
    mockEthereumSignMessage.mockResolvedValue({ success: true, payload: { signature: 'eth-signature' } });
    await renderConnect(WalletType.TREZOR_ETH, Blockchain.ETHEREUM);

    await choose('Blockchain', 2);
    await click(continueButton());
    await screen.findByRole('combobox', { name: 'Address index' });
    await click(continueButton());

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(mockOnSwitch).not.toHaveBeenCalled();
    expect(mockLogin).toHaveBeenCalledWith(
      'TrezorEth',
      '0xfirst',
      'Arbitrum',
      expect.any(Function),
      undefined,
      undefined,
      false,
    );
    expect(mockEthereumSignMessage).toHaveBeenCalledWith({ path: "m/44'/60'/0'/0/0", message: 'sign this' });
  });

  it('switches to the Ethereum Trezor when Ethereum is chosen', async () => {
    await renderConnect();

    await choose('Blockchain', 1);
    await click(continueButton());

    expect(mockOnSwitch).toHaveBeenCalledWith(WalletType.TREZOR_ETH);
    expect(mockGetAddress).not.toHaveBeenCalled();
  });

  it('switches to the Bitcoin Trezor when Bitcoin is chosen on the Ethereum Trezor', async () => {
    await renderConnect(WalletType.TREZOR_ETH, Blockchain.ETHEREUM);

    await choose('Blockchain', 0);
    await click(continueButton());

    expect(mockOnSwitch).toHaveBeenCalledWith(WalletType.TREZOR_BTC);
  });
});

describe('ConnectTrezor login', () => {
  it('signs in with the only address of the first account', async () => {
    mockSignMessage.mockResolvedValue({ success: true, payload: { signature: 'btc-signature' } });
    await connectWithFirstAddress();

    expect(dropdown('Address index').value).toBe('0');
    expect([...dropdown('Address index').options].map((o) => o.text)).toEqual(['-', 'bc1q-first (Index 0)']);
    expect([...dropdown('Account index').options].map((o) => o.text).slice(1)).toEqual([
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
    ]);
    expect([...dropdown('Address type').options].map((o) => o.text).slice(1)).toEqual([
      'Native SegWit',
      'SegWit',
      'Legacy',
    ]);

    await click(continueButton());

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(mockSignMessage).toHaveBeenCalledWith({ path: "m/84'/0'/0'/0/0", message: 'sign this', coin: 'btc' });
    expect(mockLogin).toHaveBeenCalledWith(
      'TrezorBtc',
      'bc1q-first',
      'Bitcoin',
      expect.any(Function),
      undefined,
      undefined,
      false,
    );
    expect(mockOnCancel).not.toHaveBeenCalled();
  });

  // SEC-275: over a live session the sign-in logs that session out and replaces it
  it('marks the sign-in over a live session as replacing it', async () => {
    mockIsLoggedIn = true;
    mockSignMessage.mockResolvedValue({ success: true, payload: { signature: 'btc-signature' } });
    await connectWithFirstAddress();
    await click(continueButton());

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(mockLogout).toHaveBeenCalled();
    expect(mockLogin).toHaveBeenCalledWith(
      'TrezorBtc',
      'bc1q-first',
      'Bitcoin',
      expect.any(Function),
      undefined,
      undefined,
      true,
    );
  });

  it('does nothing on continue while no address is selected', async () => {
    await connectWithFirstAddress();

    await choose('Address index', -1);
    expect(continueButton()).toHaveAttribute('data-disabled', 'true');
    await click(continueButton());

    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockSignMessage).not.toHaveBeenCalled();
  });

  it('a closed popup or Suite while connecting is no error', async () => {
    mockGetAddress.mockResolvedValue(popupClosed);

    await renderConnect();
    await click(continueButton());

    await waitFor(() => expect(mockOnCancel).toHaveBeenCalledTimes(1));
    await expectNoErrorReported();
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  it('a closed popup or Suite while signing the login is no error', async () => {
    mockSignMessage.mockResolvedValue(popupClosed);
    await connectWithFirstAddress();

    await click(continueButton());

    await waitFor(() => expect(mockOnCancel).toHaveBeenCalledTimes(1));
    await expectNoErrorReported();
    expect(mockSignMessage).toHaveBeenCalledWith({ path: "m/84'/0'/0'/0/0", message: 'sign this', coin: 'btc' });
  });

  it('any other Trezor failure is shown with its message and reported', async () => {
    mockGetAddress.mockResolvedValue(deviceDisconnected);

    await renderConnect();
    await click(continueButton());

    expect(await screen.findByText('Connection failed!')).toBeInTheDocument();
    expect(screen.getByText('Trezor not connected: Device disconnected')).toBeInTheDocument();
    await waitFor(() => expect(mockReportClientError).toHaveBeenCalledTimes(1));
    expect(mockOnCancel).not.toHaveBeenCalled();
  });

  it('switches the blockchain of the signed-in Trezor without asking the device again', async () => {
    mockActiveWallet = WalletType.TREZOR_BTC;
    mockSession = { address: 'bc1q-session' };

    await renderConnect();

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(mockSwitchBlockchain).toHaveBeenCalledWith('Bitcoin');
    expect(mockGetAddress).not.toHaveBeenCalled();
  });

  it('signs the session address with the first address of the first account when connecting it again', async () => {
    mockActiveWallet = WalletType.TREZOR_BTC;
    mockSession = { address: 'bc1q-session' };
    mockSignMessage.mockResolvedValue({ success: true, payload: { signature: 'btc-signature' } });

    await renderConnect(WalletType.TREZOR_BTC, Blockchain.BITCOIN, true);

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(mockSignMessage).toHaveBeenCalledWith({ path: "m/84'/0'/0'/0/0", message: 'sign this', coin: 'btc' });
    expect(mockGetAddress).not.toHaveBeenCalled();
  });

  it('asks the device for the address when the Trezor is active without a session', async () => {
    mockActiveWallet = WalletType.TREZOR_BTC;
    mockGetAddress.mockResolvedValue({ success: true, payload: { address: 'bc1q-first' } });

    await renderConnect();

    expect(await screen.findByRole('combobox', { name: 'Address index' })).toBeInTheDocument();
    expect(mockGetAddress).toHaveBeenCalledWith({ path: "m/84'/0'/0'/0/0", showOnTrezor: false });
  });
});

describe('ConnectTrezor addresses', () => {
  it('loads more addresses after the ones shown and signs with the chosen one', async () => {
    mockSignMessage.mockResolvedValue({ success: true, payload: { signature: 'btc-signature' } });
    await connectWithFirstAddress();

    // the first load starts again at index 0 for the address type shown
    mockGetAddress.mockResolvedValueOnce(addresses('bc1-a', 10));
    await click(loadMoreButton());
    expect(mockGetAddress).toHaveBeenLastCalledWith({
      bundle: Array.from({ length: 10 }, (_, i) => ({ path: `m/84'/0'/0'/0/${i}`, showOnTrezor: false })),
    });
    expect(dropdown('Address index').options).toHaveLength(11);

    mockGetAddress.mockResolvedValueOnce(addresses('bc1-b', 10));
    await click(loadMoreButton());
    expect(mockGetAddress).toHaveBeenLastCalledWith({
      bundle: Array.from({ length: 10 }, (_, i) => ({ path: `m/84'/0'/0'/0/${10 + i}`, showOnTrezor: false })),
    });
    expect(dropdown('Address index').options).toHaveLength(21);
    expect(loadMoreButton()).toHaveTextContent(/^Load more addresses$/);

    await choose('Address index', 12);
    await click(continueButton());

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(mockLogin).toHaveBeenCalledWith(
      'TrezorBtc',
      'bc1-b-2',
      'Bitcoin',
      expect.any(Function),
      undefined,
      undefined,
      false,
    );
    expect(mockSignMessage).toHaveBeenCalledWith({ path: "m/84'/0'/0'/0/12", message: 'sign this', coin: 'btc' });
  });

  it('loads the addresses of another account and address type from index 0', async () => {
    mockSignMessage.mockResolvedValue({ success: true, payload: { signature: 'btc-signature' } });
    await connectWithFirstAddress();

    mockGetAddress.mockResolvedValueOnce(addresses('bc1-acc2', 10));
    await choose('Account index', 2);
    expect(mockGetAddress).toHaveBeenLastCalledWith({
      bundle: Array.from({ length: 10 }, (_, i) => ({ path: `m/84'/0'/2'/0/${i}`, showOnTrezor: false })),
    });
    // a changed account clears the chosen address
    expect(dropdown('Address index').value).toBe('');

    mockGetAddress.mockResolvedValueOnce(addresses('bc1-legacy', 10));
    await choose('Address type', 2);
    expect(mockGetAddress).toHaveBeenLastCalledWith({
      bundle: Array.from({ length: 10 }, (_, i) => ({ path: `m/44'/0'/2'/0/${i}`, showOnTrezor: false })),
    });
    expect([...dropdown('Address index').options].map((o) => o.text).slice(1, 3)).toEqual([
      'bc1-legacy-0 (Index 0)',
      'bc1-legacy-1 (Index 1)',
    ]);

    await choose('Address index', 4);
    await click(continueButton());

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(mockSignMessage).toHaveBeenCalledWith({ path: "m/44'/0'/2'/0/4", message: 'sign this', coin: 'btc' });
  });

  it('shows a failed load and ends its spinner', async () => {
    await connectWithFirstAddress();

    let fail: (value: unknown) => void = () => undefined;
    mockGetAddress.mockReturnValueOnce(new Promise((resolve) => (fail = resolve)));
    await click(loadMoreButton());
    expect(loadMoreButton()).toHaveTextContent('Load more addresses (loading)');
    expect(dropdown('Address index')).toBeDisabled();

    await act(async () => fail(deviceDisconnected));

    expect(screen.getByText('Connection failed!')).toBeInTheDocument();
    expect(screen.getByText('Trezor not connected: Device disconnected')).toBeInTheDocument();
    expect(loadMoreButton()).toHaveTextContent(/^Load more addresses$/);
    expect(dropdown('Address index')).not.toBeDisabled();
    await waitFor(() => expect(mockReportClientError).toHaveBeenCalledTimes(1));

    // the next load clears the error
    mockGetAddress.mockResolvedValueOnce(addresses('bc1-a', 10));
    await click(loadMoreButton());
    expect(screen.queryByText('Connection failed!')).not.toBeInTheDocument();
    expect(dropdown('Address index').options).toHaveLength(11);
  });

  it('a closed popup or Suite while loading is no error and ends the spinner', async () => {
    await connectWithFirstAddress();

    mockGetAddress.mockResolvedValueOnce(popupClosed);
    await click(loadMoreButton());

    expect(loadMoreButton()).toHaveTextContent(/^Load more addresses$/);
    await expectNoErrorReported();
    expect(mockOnCancel).not.toHaveBeenCalled();
  });
});
