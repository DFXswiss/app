const mockBuyProps = jest.fn();
const mockSellProps = jest.fn();

jest.mock('@dfx.swiss/react', () => ({}));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="trade-loading" />,
}));
jest.mock('../screens/buy.screen', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockBuyProps(props);
    return <div data-testid="buy-screen" />;
  },
}));
jest.mock('../screens/sell.screen', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockSellProps(props);
    return <div data-testid="sell-screen" />;
  },
}));

import { render, screen } from '@testing-library/react';
import { WalletTrade } from '../components/home/wallet-trade';

describe('WalletTrade', () => {
  it('shows the app buy form in wallet mode on the regtest chain it is given, with a spinner while it loads', async () => {
    const onDone = jest.fn();
    const onBusy = jest.fn();
    render(<WalletTrade kind="buy" blockchain="BitcoinRegtest" onDone={onDone} onBusy={onBusy} />);
    expect(screen.getByTestId('trade-loading')).toBeInTheDocument();
    expect(await screen.findByTestId('buy-screen')).toBeInTheDocument();
    expect(mockBuyProps).toHaveBeenLastCalledWith({ wallet: { blockchain: 'BitcoinRegtest', onDone, onBusy } });
    expect(mockSellProps).not.toHaveBeenCalled();
  });

  it('shows the app sell form in wallet mode on the mainnet chain it is given', async () => {
    const onDone = jest.fn();
    const onBusy = jest.fn();
    render(<WalletTrade kind="sell" blockchain="Bitcoin" onDone={onDone} onBusy={onBusy} />);
    expect(await screen.findByTestId('sell-screen')).toBeInTheDocument();
    expect(mockSellProps).toHaveBeenLastCalledWith({ wallet: { blockchain: 'Bitcoin', onDone, onBusy } });
    expect(mockBuyProps).not.toHaveBeenCalled();
  });
});
