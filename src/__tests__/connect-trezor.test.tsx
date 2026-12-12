// A closed Trezor Connect popup during connect or login ends like a cancel: no error is shown or reported, and the user
// is back at the wallet selection. The real connect component, connect base and Trezor hook run; only Trezor Connect
// below the hook is replaced, answering the way it does when the user closes its popup.

const mockReportClientError = jest.fn();
const mockLogin = jest.fn();
const mockLogout = jest.fn();
const mockOnLogin = jest.fn();
const mockOnCancel = jest.fn();
const mockOnSwitch = jest.fn();
const mockGetAddress = jest.fn();
const mockSignMessage = jest.fn();

jest.mock('@trezor/connect-web', () => ({
  __esModule: true,
  default: {
    init: () => Promise.resolve(),
    getAddress: (...args: unknown[]) => mockGetAddress(...args),
    ethereumGetAddress: () => Promise.reject(new Error('unexpected Ethereum call')),
    signMessage: (...args: unknown[]) => mockSignMessage(...args),
    ethereumSignMessage: () => Promise.reject(new Error('unexpected Ethereum call')),
  },
}));

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  useAuthContext: () => ({ session: undefined }),
  useSessionContext: () => ({ logout: mockLogout }),
  useUserContext: () => ({ user: undefined }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  Form: ({ children }: { children: React.ReactNode }) => <form>{children}</form>,
  SpinnerSize: { LG: 'lg' },
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { MIN: 'min' },
  StyledDropdown: ({ label }: { label: string }) => <span>{label}</span>,
  StyledLoadingSpinner: () => null,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    // Trezor Connect is initialized already
    get: () => true,
    put: () => undefined,
  }),
}));

jest.mock('../contexts/wallet.context', () => {
  const WalletBlockchains: Record<string, string[]> = { TrezorBtc: ['Bitcoin'], TrezorEth: ['Ethereum'] };

  return {
    WalletType: { TREZOR_BTC: 'TrezorBtc', TREZOR_ETH: 'TrezorEth' },
    WalletBlockchains,
    supportsBlockchain: (wallet: string, blockchain: string) => WalletBlockchains[wallet]?.includes(blockchain),
    useWalletContext: () => ({ login: mockLogin, activeWallet: undefined }),
  };
});

jest.mock('../hooks/blockchain.hook', () => ({ useBlockchain: () => ({ toString: (b: string) => b }) }));

jest.mock('../components/home/sign-hint', () => ({ SignHint: () => null }));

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

// The answer of Trezor Connect (9.6, 9.7 and 10) when the user closes its popup (lib/impl/core-in-popup.js).
const popupClosed = { success: false, payload: { error: 'Popup closed', code: 'Method_Interrupted' } };

async function renderConnect() {
  render(
    <MemoryRouter initialEntries={['/login']}>
      <ConnectTrezor
        rootRef={createRef<HTMLDivElement>()}
        wallet={WalletType.TREZOR_BTC}
        blockchain={Blockchain.BITCOIN}
        isConnect={false}
        onLogin={mockOnLogin}
        onCancel={mockOnCancel}
        onSwitch={mockOnSwitch}
      />
    </MemoryRouter>,
  );

  // the connect base asks whether Trezor Connect is supported before it shows the content
  await act(async () => undefined);
}

async function clickContinue() {
  await act(async () => {
    fireEvent.click(screen.getByText('Continue in Trezor Connect'));
  });
}

async function expectCancelled() {
  await waitFor(() => expect(mockOnCancel).toHaveBeenCalledTimes(1));
  // the report runs in an effect after the error is rendered, so give it the chance to happen
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(screen.queryByText('Connection failed!')).not.toBeInTheDocument();
  expect(screen.queryByText(/Popup closed/)).not.toBeInTheDocument();
  expect(mockReportClientError).not.toHaveBeenCalled();
  expect(mockOnLogin).not.toHaveBeenCalled();
}

beforeEach(() => {
  jest.clearAllMocks();
  mockLogout.mockResolvedValue(undefined);
  // the login asks for the signature right away, as the wallet context does after fetching the sign message
  mockLogin.mockImplementation(
    (_wallet: string, address: string, _chain: string, onSign: (a: string, m: string) => Promise<string>) =>
      onSign(address, 'sign this'),
  );
});

describe('ConnectTrezor', () => {
  it('a popup closed while connecting is no error', async () => {
    mockGetAddress.mockResolvedValue(popupClosed);

    await renderConnect();
    await clickContinue();

    await expectCancelled();
    expect(mockGetAddress).toHaveBeenCalledTimes(1);
  });

  it('a popup closed while signing the login is no error', async () => {
    mockGetAddress.mockResolvedValue({ success: true, payload: { address: 'bc1q-first' } });
    mockSignMessage.mockResolvedValue(popupClosed);

    await renderConnect();
    await clickContinue();

    // the only address is selected, so the next click signs in with it
    expect(await screen.findByText('Address index')).toBeInTheDocument();
    await clickContinue();

    await expectCancelled();
    expect(mockSignMessage).toHaveBeenCalledWith({ path: "m/84'/0'/0'/0/0", message: 'sign this', coin: 'btc' });
  });

  it('any other Trezor failure is still shown and reported', async () => {
    mockGetAddress.mockResolvedValue({
      success: false,
      payload: { error: 'Device disconnected', code: 'Device_Disconnected' },
    });

    await renderConnect();
    await clickContinue();

    expect(await screen.findByText('Connection failed!')).toBeInTheDocument();
    expect(screen.getByText('Trezor not connected: Device disconnected')).toBeInTheDocument();
    await waitFor(() => expect(mockReportClientError).toHaveBeenCalledTimes(1));
    expect(mockOnCancel).not.toHaveBeenCalled();
  });
});
