const mockBuyProps = jest.fn();
const mockSellProps = jest.fn();
const mockFlowProps = jest.fn();
const mockSellFlowProps = jest.fn();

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
jest.mock('../components/home/wallet-buy/wallet-buy-flow', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockFlowProps(props);
    return <div data-testid="wallet-buy-flow" />;
  },
}));
jest.mock('../components/home/wallet-sell/wallet-sell-flow', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockSellFlowProps(props);
    return <div data-testid="wallet-sell-flow" />;
  },
}));

import { render, screen } from '@testing-library/react';
import { WalletTrade } from '../components/home/wallet-trade';
import { FeatureFlags } from '../config/feature-flags';

describe('WalletTrade', () => {
  const original = FeatureFlags.walletBuyFlow;
  const originalSell = FeatureFlags.walletSellFlow;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(() => {
    FeatureFlags.walletBuyFlow = original;
    FeatureFlags.walletSellFlow = originalSell;
    delete window.__dfxWalletSellFlowOff;
  });

  it('shows the app buy form in wallet mode on the regtest chain it is given, with a spinner while it loads (switch walletBuyFlow off)', async () => {
    FeatureFlags.walletBuyFlow = false;
    const onDone = jest.fn();
    const onBusy = jest.fn();
    render(<WalletTrade kind="buy" blockchain="BitcoinRegtest" onDone={onDone} onBusy={onBusy} />);
    expect(screen.getByTestId('trade-loading')).toBeInTheDocument();
    expect(await screen.findByTestId('buy-screen')).toBeInTheDocument();
    expect(mockBuyProps).toHaveBeenLastCalledWith({ wallet: { blockchain: 'BitcoinRegtest', onDone, onBusy } });
    expect(mockSellProps).not.toHaveBeenCalled();
    expect(mockFlowProps).not.toHaveBeenCalled();
  });

  it("shows the wallet's own two-step bank purchase on the chain it is given (switch walletBuyFlow on)", async () => {
    FeatureFlags.walletBuyFlow = true;
    const onDone = jest.fn();
    const onBusy = jest.fn();
    render(<WalletTrade kind="buy" blockchain="Bitcoin" onDone={onDone} onBusy={onBusy} />);
    expect(await screen.findByTestId('wallet-buy-flow')).toBeInTheDocument();
    expect(mockFlowProps).toHaveBeenLastCalledWith({ blockchain: 'Bitcoin', onDone, onBusy });
    expect(mockBuyProps).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'shows the app sell form in wallet mode on the mainnet chain it is given (switch walletSellFlow off, walletBuyFlow %p)',
    async (on) => {
      FeatureFlags.walletBuyFlow = on;
      FeatureFlags.walletSellFlow = false;
      const onDone = jest.fn();
      const onBusy = jest.fn();
      render(<WalletTrade kind="sell" blockchain="Bitcoin" onDone={onDone} onBusy={onBusy} />);
      expect(await screen.findByTestId('sell-screen')).toBeInTheDocument();
      expect(mockSellProps).toHaveBeenLastCalledWith({ wallet: { blockchain: 'Bitcoin', onDone, onBusy } });
      expect(mockBuyProps).not.toHaveBeenCalled();
      expect(mockFlowProps).not.toHaveBeenCalled();
    },
  );

  it("shows the wallet's own two-step bank sale on the chain it is given (switch walletSellFlow on)", async () => {
    FeatureFlags.walletSellFlow = true;
    const onDone = jest.fn();
    const onBusy = jest.fn();
    render(<WalletTrade kind="sell" blockchain="Bitcoin" onDone={onDone} onBusy={onBusy} />);
    expect(await screen.findByTestId('wallet-sell-flow')).toBeInTheDocument();
    expect(mockSellFlowProps).toHaveBeenLastCalledWith({ blockchain: 'Bitcoin', onDone, onBusy });
    expect(mockSellProps).not.toHaveBeenCalled();
  });

  it('shows the app sell form while the switch walletSellFlow is switched off at runtime (test builds only)', async () => {
    FeatureFlags.walletSellFlow = true;
    window.__dfxWalletSellFlowOff = true;
    render(<WalletTrade kind="sell" blockchain="Bitcoin" onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(await screen.findByTestId('sell-screen')).toBeInTheDocument();
    expect(mockSellFlowProps).not.toHaveBeenCalled();
    delete window.__dfxWalletSellFlowOff;
  });
});
