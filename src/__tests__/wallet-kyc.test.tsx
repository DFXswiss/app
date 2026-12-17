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

describe('WalletKyc', () => {
  it('shows the app KYC flow in wallet mode with the wallet page as the return page of the mail', async () => {
    const onDone = jest.fn();
    render(<WalletKyc returnTo="buy" onDone={onDone} />);
    expect(screen.getByTestId('kyc-loading')).toBeInTheDocument();
    expect(await screen.findByTestId('kyc-screen')).toBeInTheDocument();
    expect(mockKycProps).toHaveBeenLastCalledWith({
      wallet: { redirectUri: 'https://app.example/wallet/kyc?return=buy', onDone },
    });
  });

  it('names the wallet home as the return page without another one', async () => {
    const onDone = jest.fn();
    render(<WalletKyc returnTo="home" onDone={onDone} />);
    expect(await screen.findByTestId('kyc-screen')).toBeInTheDocument();
    expect(mockKycProps).toHaveBeenLastCalledWith({
      wallet: { redirectUri: 'https://app.example/wallet/kyc?return=home', onDone },
    });
  });
});
