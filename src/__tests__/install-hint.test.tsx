let mockIsMobile = false;

jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  return {
    StyledButtonWidth: { SM: 'sm' },
    StyledVerticalStack: ({ children }: { children?: unknown }) =>
      React.createElement('div', null, children as JSX.Element),
    StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) =>
      React.createElement('button', { type: 'button', onClick }, label),
    StyledLink: ({ label, url }: { label: string; url: string }) => React.createElement('a', { href: url }, label),
  };
});

jest.mock('react-device-detect', () => ({
  get isMobile() {
    return mockIsMobile;
  },
}));

jest.mock('react-i18next', () => ({
  Trans: ({ children }: { children?: unknown }) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const React = require('react');
    return React.createElement('span', null, children as JSX.Element);
  },
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, key: string) => key }),
}));

// The real WalletType enum is used, so the dependencies of wallet.context are stubbed.
jest.mock('@dfx.swiss/react/dist/definitions/auth', () => ({
  AuthWalletType: { METAMASK: 'MetaMask', WALLET_BROWSER: 'WalletBrowser', RABBY: 'Rabby' },
}));

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { ETHEREUM: 'Ethereum', BITCOIN: 'Bitcoin' },
  Utils: { isJwt: () => false },
  useApiSession: () => ({ updateSession: () => undefined }),
  useAuth: () => ({ getSignMessage: () => undefined }),
  useSessionContext: () => ({
    isInitialized: false,
    isLoggedIn: false,
    logout: () => undefined,
    authenticate: () => undefined,
  }),
  useUserContext: () => ({ addSpecialCode: () => undefined, reloadUser: () => undefined }),
}));

jest.mock('../hooks/wallets/metamask.hook', () => ({
  WalletType: { META_MASK: 'MetaMask', RABBY: 'Rabby', IN_APP_BROWSER: 'InAppBrowser' },
  useMetaMask: () => ({ getWalletType: () => undefined }),
}));

jest.mock('../hooks/store.hook', () => ({
  useStore: () => ({
    activeWallet: { get: () => undefined, set: () => undefined, remove: () => undefined },
  }),
}));

jest.mock('../contexts/balance.context', () => ({
  useBalanceContext: () => ({ readBalances: () => undefined }),
}));

jest.mock('browser-lang', () => ({
  __esModule: true,
  default: () => 'en',
}));

jest.mock('jwt-decode', () => ({
  jwtDecode: () => ({}),
}));

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ isInitialized: true, params: {}, setRedirectPath: () => undefined }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { InstallHint } from '../components/home/install-hint';
import { WalletType } from '../contexts/wallet.context';

function renderHint(type: WalletType) {
  const onConfirm = jest.fn();
  const view = render(<InstallHint type={type} onConfirm={onConfirm} />);
  return { ...view, onConfirm };
}

function clickOk(onConfirm: jest.Mock) {
  fireEvent.click(screen.getByRole('button', { name: 'OK' }));
  expect(onConfirm).toHaveBeenCalledTimes(1);
}

function expectedHeading(type: WalletType): string | undefined {
  switch (type) {
    case WalletType.META_MASK:
      return 'Please install MetaMask or Rabby!';
    case WalletType.LEDGER_BTC:
    case WalletType.LEDGER_ETH:
    case WalletType.BITBOX_BTC:
    case WalletType.BITBOX_ETH:
      return mockIsMobile ? 'Mobile not supported!' : 'Browser not supported!';
    case WalletType.TREZOR_BTC:
    case WalletType.TREZOR_ETH:
      return 'Trezor Suite not available!';
    case WalletType.PHANTOM_SOL:
      return 'Please install Phantom!';
    case WalletType.TRUST_SOL:
    case WalletType.TRUST_TRX:
      return 'Please install Trust!';
    case WalletType.TRONLINK_TRX:
      return 'Please install TronLink!';
    case WalletType.PASSKEY:
    case WalletType.CLI_BTC:
    case WalletType.CLI_LN:
    case WalletType.CLI_FIRO:
    case WalletType.CLI_XMR:
    case WalletType.CLI_ZANO:
    case WalletType.CLI_ICP:
    case WalletType.CLI_ETH:
    case WalletType.CLI_ADA:
    case WalletType.CLI_AR:
    case WalletType.CLI_SOL:
    case WalletType.CLI_TRX:
    case WalletType.CLI_SPARK:
    case WalletType.CLI_ARK:
    case WalletType.DFX_TARO:
    case WalletType.WALLET_CONNECT:
    case WalletType.CAKE:
    case WalletType.MONERO:
    case WalletType.MAIL:
    case WalletType.ADDRESS:
      return undefined;
  }
}

function expectedLinks(type: WalletType): string[] {
  switch (type) {
    case WalletType.META_MASK:
      return ['metamask.io', 'rabby.io'];
    case WalletType.LEDGER_BTC:
    case WalletType.LEDGER_ETH:
    case WalletType.BITBOX_BTC:
    case WalletType.BITBOX_ETH:
      return ['caniuse.com'];
    case WalletType.TREZOR_BTC:
    case WalletType.TREZOR_ETH:
      return ['trezor.io'];
    case WalletType.PHANTOM_SOL:
      return ['phantom.app'];
    case WalletType.TRUST_SOL:
    case WalletType.TRUST_TRX:
      return ['trustwallet.com'];
    case WalletType.TRONLINK_TRX:
      return ['tronlink.org'];
    default:
      return [];
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  mockIsMobile = false;
});

describe('InstallHint MetaMask', () => {
  it('explains how to install MetaMask or Rabby and confirms', () => {
    const { onConfirm } = renderHint(WalletType.META_MASK);

    expect(screen.getByText('Please install MetaMask or Rabby!')).toBeInTheDocument();
    expect(
      screen.getByText('You need to install the MetaMask or Rabby browser extension to be able to use this service.'),
    ).toBeInTheDocument();
    expect(screen.getByText('metamask.io')).toHaveAttribute('href', 'https://metamask.io');
    expect(screen.getByText('rabby.io')).toHaveAttribute('href', 'https://rabby.io/');
    expect(screen.getByText(/Visit/)).toBeInTheDocument();
    expect(screen.getByText(/for more details/)).toBeInTheDocument();

    clickOk(onConfirm);
  });
});

describe('InstallHint WebHID', () => {
  it.each([WalletType.LEDGER_BTC, WalletType.LEDGER_ETH, WalletType.BITBOX_BTC, WalletType.BITBOX_ETH])(
    'explains the browser requirement for %s on a desktop',
    (wallet) => {
      const { onConfirm } = renderHint(wallet);

      expect(screen.getByText('Browser not supported!')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Please use a desktop device with a compatible browser (e.g. Chrome) to be able to use this service.',
        ),
      ).toBeInTheDocument();
      expect(screen.getByText('caniuse.com')).toHaveAttribute('href', 'https://caniuse.com/webhid');

      clickOk(onConfirm);
    },
  );

  it('explains the missing support on a mobile device', () => {
    mockIsMobile = true;
    const { onConfirm } = renderHint(WalletType.LEDGER_BTC);

    expect(screen.getByText('Mobile not supported!')).toBeInTheDocument();
    expect(screen.queryByText('Browser not supported!')).not.toBeInTheDocument();

    clickOk(onConfirm);
  });
});

describe('InstallHint Trezor', () => {
  it.each([WalletType.TREZOR_BTC, WalletType.TREZOR_ETH])('explains the Trezor Suite requirement for %s', (wallet) => {
    const { onConfirm } = renderHint(wallet);

    expect(screen.getByText('Trezor Suite not available!')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Please install the Trezor Suite desktop app, or use a Chromium browser (e.g. Chrome) for Trezor Suite Web, to be able to use this service.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('trezor.io')).toHaveAttribute('href', 'https://trezor.io/trezor-suite');
    // Trezor Bridge is gone with Trezor Connect 10, so the hint no longer asks for it.
    expect(screen.queryByText(/Bridge/)).toBeNull();

    clickOk(onConfirm);
  });
});

describe('InstallHint Phantom', () => {
  it('explains how to install Phantom', () => {
    const { onConfirm } = renderHint(WalletType.PHANTOM_SOL);

    expect(screen.getByText('Please install Phantom!')).toBeInTheDocument();
    expect(
      screen.getByText('You need to install the Phantom browser extension to be able to use this service.'),
    ).toBeInTheDocument();
    expect(screen.getByText('phantom.app')).toHaveAttribute('href', 'https://phantom.app/');

    clickOk(onConfirm);
  });
});

describe('InstallHint Trust', () => {
  it.each([WalletType.TRUST_SOL, WalletType.TRUST_TRX])('explains how to install Trust for %s', (wallet) => {
    const { onConfirm } = renderHint(wallet);

    expect(screen.getByText('Please install Trust!')).toBeInTheDocument();
    expect(
      screen.getByText('You need to install the Trust browser extension to be able to use this service.'),
    ).toBeInTheDocument();
    expect(screen.getByText('trustwallet.com')).toHaveAttribute('href', 'https://trustwallet.com');

    clickOk(onConfirm);
  });
});

describe('InstallHint TronLink', () => {
  it('explains how to install TronLink', () => {
    const { onConfirm } = renderHint(WalletType.TRONLINK_TRX);

    expect(screen.getByText('Please install TronLink!')).toBeInTheDocument();
    expect(
      screen.getByText('You need to install the TronLink browser extension to be able to use this service.'),
    ).toBeInTheDocument();
    expect(screen.getByText('tronlink.org')).toHaveAttribute('href', 'https://www.tronlink.org');

    clickOk(onConfirm);
  });
});

describe('InstallHint without an install hint', () => {
  it.each<WalletType>([
    WalletType.PASSKEY,
    WalletType.CLI_BTC,
    WalletType.CLI_LN,
    WalletType.CLI_FIRO,
    WalletType.CLI_XMR,
    WalletType.CLI_ZANO,
    WalletType.CLI_ICP,
    WalletType.CLI_ETH,
    WalletType.CLI_ADA,
    WalletType.CLI_AR,
    WalletType.CLI_SOL,
    WalletType.CLI_TRX,
    WalletType.CLI_SPARK,
    WalletType.CLI_ARK,
    WalletType.DFX_TARO,
    WalletType.WALLET_CONNECT,
    WalletType.CAKE,
    WalletType.MONERO,
    WalletType.MAIL,
    WalletType.ADDRESS,
  ])('renders nothing for %s', (wallet) => {
    const { container } = renderHint(wallet);

    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for an unknown wallet type', () => {
    const onConfirm = jest.fn();

    expect(InstallHint({ type: 'Unknown' as WalletType, onConfirm })).toBeUndefined();
  });

  it('shows no Alby install hint any more', () => {
    const { container } = renderHint('Alby' as WalletType);

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText('getalby.com')).toBeNull();
  });
});

describe('InstallHint for every WalletType', () => {
  it('renders the matching hint or an empty fragment for every WalletType', () => {
    for (const type of Object.values(WalletType) as WalletType[]) {
      const { unmount } = renderHint(type);
      const heading = expectedHeading(type);

      if (heading) {
        expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
        for (const label of expectedLinks(type)) {
          expect(screen.getByText(label)).toBeInTheDocument();
        }
      } else {
        expect(screen.queryByRole('heading')).toBeNull();
      }

      unmount();
    }
  });
});
