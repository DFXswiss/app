const mockKycProps = jest.fn();

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="kyc-loading" />,
}));
jest.mock('../screens/kyc.screen', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockKycProps(props);
    return <div data-testid="kyc-screen" />;
  },
}));
jest.mock('../util/app-origin', () => ({ appOrigin: () => 'https://app.example' }));

import { render, screen } from '@testing-library/react';
import { WalletKyc } from '../components/home/wallet-kyc';
import { SendPageStepContext, type SendPageStep } from '../components/home/wallet/passkey-wallet-page';

function pageStep(setBack: SendPageStep['setBack']): SendPageStep {
  return { report: jest.fn(), setBack, barHidden: false, formShown: false, name: jest.fn() };
}

describe('WalletKyc', () => {
  beforeEach(() => mockKycProps.mockClear());

  it('shows the app KYC flow in wallet mode with the wallet page as the return page of the mail', async () => {
    const onDone = jest.fn();
    const setBack = jest.fn();
    render(
      <SendPageStepContext.Provider value={pageStep(setBack)}>
        <WalletKyc returnTo="buy" onDone={onDone} />
      </SendPageStepContext.Provider>,
    );
    expect(await screen.findByTestId('kyc-screen')).toBeInTheDocument();
    // the flow's inner way back goes to the Back of the wallet page that frames it
    expect(mockKycProps).toHaveBeenLastCalledWith({
      wallet: { redirectUri: 'https://app.example/wallet/kyc?return=buy', onDone, setBack },
    });
  });

  it('names the wallet home as the return page without another one, and has no way back outside a wallet page', async () => {
    const onDone = jest.fn();
    render(<WalletKyc returnTo="home" onDone={onDone} />);
    expect(await screen.findByTestId('kyc-screen')).toBeInTheDocument();
    const { wallet } = mockKycProps.mock.calls[mockKycProps.mock.calls.length - 1][0] as {
      wallet: { redirectUri: string; onDone: () => void; setBack: (handler?: () => void) => void };
    };
    expect(wallet.redirectUri).toBe('https://app.example/wallet/kyc?return=home');
    expect(wallet.onDone).toBe(onDone);
    expect(wallet.setBack(() => undefined)).toBeUndefined();
  });

  it('requests the code of the flow once, and again after a request that failed', async () => {
    jest.resetModules();
    let reachable = false;
    jest.doMock('../screens/kyc.screen', () => {
      if (!reachable) throw new Error('chunk not loaded');
      return { __esModule: true, default: () => null };
    });
    const { preloadWalletKyc } = await import('../components/home/wallet-kyc');
    await expect(preloadWalletKyc()).rejects.toThrow('chunk not loaded');
    reachable = true;
    const loading = preloadWalletKyc();
    await expect(loading).resolves.toHaveProperty('default');
    expect(preloadWalletKyc()).toBe(loading);
  });
});
