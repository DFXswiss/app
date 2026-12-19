// The MetaMask entry of the login (connect-metamask.tsx): with walletLoginResilience it opens the browser wallet
// screen of connect-injected.tsx; off, the earlier screen on ConnectBase, whose account step and mobile fallback are
// checked here (the rejections of that screen: connect-wallet-rejection.test.tsx).

const mockRequestAccount = jest.fn();
const mockRequestBlockchain = jest.fn();
const mockRequestChangeToBlockchain = jest.fn();
let mockIsMobile = false;
let mockBaseProps: Record<string, any> | undefined;

jest.mock('react-device-detect', () => ({
  get isMobile() {
    return mockIsMobile;
  },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledButtonColor: { GRAY_OUTLINE: 'gray-outline' },
  StyledButtonWidth: { MIN: 'min' },
  StyledLoadingSpinner: () => null,
  StyledButton: () => null,
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_k: string, t: string) => t }),
}));

jest.mock('../contexts/wallet.context', () => ({
  WalletType: { META_MASK: 'MetaMask', WALLET_CONNECT: 'WalletConnect' },
}));

jest.mock('../hooks/wallets/metamask.hook', () => ({
  useMetaMask: () => ({
    isInstalled: () => true,
    requestAccount: mockRequestAccount,
    requestBlockchain: mockRequestBlockchain,
    requestChangeToBlockchain: mockRequestChangeToBlockchain,
    sign: jest.fn(),
  }),
}));

jest.mock('../components/home/connect-base', () => ({
  ConnectBase: (props: Record<string, unknown>) => {
    mockBaseProps = props;
    return <div>legacy screen</div>;
  },
}));

jest.mock('../components/home/wallet/connect-injected', () => ({
  __esModule: true,
  default: () => <div>browser wallet screen</div>,
}));

import { render, screen } from '@testing-library/react';
import { createRef } from 'react';
import ConnectMetaMask from '../components/home/wallet/connect-metamask';
import { FeatureFlags } from '../config/feature-flags';
import { WalletType } from '../contexts/wallet.context';

const resilience = FeatureFlags.walletLoginResilience;

function renderEntry() {
  return render(
    <ConnectMetaMask
      rootRef={createRef<HTMLDivElement>()}
      wallet={WalletType.META_MASK}
      isConnect={false}
      onLogin={jest.fn()}
      onCancel={jest.fn()}
      onSwitch={jest.fn()}
    />,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockIsMobile = false;
  mockBaseProps = undefined;
});

afterAll(() => {
  FeatureFlags.walletLoginResilience = resilience;
});

it('opens the browser wallet screen with walletLoginResilience on', () => {
  FeatureFlags.walletLoginResilience = true;
  renderEntry();

  expect(screen.getByText('browser wallet screen')).toBeInTheDocument();
  expect(mockBaseProps).toBeUndefined();
});

describe('with walletLoginResilience off', () => {
  beforeEach(() => {
    FeatureFlags.walletLoginResilience = false;
  });

  it('falls back to WalletConnect only on a mobile browser', () => {
    renderEntry();
    expect(screen.getByText('legacy screen')).toBeInTheDocument();
    expect(mockBaseProps?.fallback).toBeUndefined();

    mockIsMobile = true;
    renderEntry();
    expect(mockBaseProps?.fallback).toBe(WalletType.WALLET_CONNECT);
  });

  it('refuses a wallet that shares no account', async () => {
    mockRequestAccount.mockResolvedValue(undefined);
    renderEntry();

    await expect(mockBaseProps?.getAccount('MetaMask', 'Ethereum')).rejects.toThrow(
      'Permission denied or account not verified',
    );
  });

  it('switches the chain only when the wallet is on another one', async () => {
    mockRequestAccount.mockResolvedValue('0xabc');
    mockRequestBlockchain.mockResolvedValue('Ethereum');
    renderEntry();

    await expect(mockBaseProps?.getAccount('MetaMask', 'Ethereum')).resolves.toEqual({ address: '0xabc' });
    expect(mockRequestChangeToBlockchain).not.toHaveBeenCalled();

    await mockBaseProps?.getAccount('MetaMask', 'Polygon');
    expect(mockRequestChangeToBlockchain).toHaveBeenCalledWith('Polygon');
  });
});
