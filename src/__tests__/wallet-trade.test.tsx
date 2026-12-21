const mockBuyProps = jest.fn();
const mockSellProps = jest.fn();
const mockFlowProps = jest.fn();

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

import { fireEvent, render, screen } from '@testing-library/react';
import { WalletTrade, walletTradeFits, walletTradeFrame } from '../components/home/wallet-trade';
import { FeatureFlags } from '../config/feature-flags';

// The frame of the sign-in states of /wallet/buy (WalletTradeFrameSlot of passkey-desk.tsx): the FitScreen of the
// wallet's own bank purchase, the content on top and Try again pinned as the main button; nothing for another page or
// with walletBuyFlow off.
describe('walletTradeFrame', () => {
  const original = FeatureFlags.walletBuyFlow;

  afterAll(() => {
    FeatureFlags.walletBuyFlow = original;
  });

  it('frames the sign-in states of the bank purchase in its fitted screen, the content on top', () => {
    FeatureFlags.walletBuyFlow = true;
    const onClick = jest.fn();
    const failed = walletTradeFrame('buy', {
      content: <p>DFX could not be reached</p>,
      action: { label: 'Try again', disabled: false, onClick },
      testId: 'passkey-trade-dfx',
    });
    const view = render(<>{failed}</>);
    const fit = screen.getByTestId('passkey-trade-dfx');
    expect(fit).toHaveClass('wtk-fit');
    expect(fit).toHaveAttribute('data-top', 'true');
    expect(fit.querySelector('.wtk-body')).toContainElement(screen.getByText('DFX could not be reached'));
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry).toHaveClass('wtk-primary');
    expect(fit.querySelector('.wtk-actions')).toContainElement(retry);
    fireEvent.click(retry);
    expect(onClick).toHaveBeenCalledTimes(1);
    view.unmount();

    // Waiting and locked: the content on top, no button.
    render(<>{walletTradeFrame('buy', { content: <p>Connecting</p>, testId: 'pending' })}</>);
    expect(screen.getByTestId('pending')).toHaveAttribute('data-top', 'true');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByTestId('pending').querySelector('.wtk-actions')).toBeEmptyDOMElement();
  });

  it('keeps a disabled Try again disabled', () => {
    FeatureFlags.walletBuyFlow = true;
    const onClick = jest.fn();
    render(
      <>{walletTradeFrame('buy', { content: <p>x</p>, action: { label: 'Try again', disabled: true, onClick } })}</>,
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled();
  });

  it.each([
    ['sell', true],
    ['referral', true],
    ['buy', false],
  ] as const)('frames nothing for %s with walletBuyFlow %p', (page, on) => {
    FeatureFlags.walletBuyFlow = on;
    expect(walletTradeFrame(page, { content: <p>x</p> })).toBeUndefined();
  });
});

// One predicate for the fitted bank purchase: the desk's page (handed in as fitsTrade) and the frame of its sign-in
// states. walletBuyFlow counts only with walletTradePages.
describe('walletTradeFits', () => {
  const flow = FeatureFlags.walletBuyFlow;
  const pages = FeatureFlags.walletTradePages;

  afterEach(() => {
    FeatureFlags.walletBuyFlow = flow;
    FeatureFlags.walletTradePages = pages;
  });

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
    [false, false, false],
  ])('fits /wallet/buy with walletTradePages %p and walletBuyFlow %p: %p', (tradePages, buyFlow, fits) => {
    FeatureFlags.walletTradePages = tradePages;
    FeatureFlags.walletBuyFlow = buyFlow;
    expect(walletTradeFits('buy')).toBe(fits);
    expect(walletTradeFits('sell')).toBe(false);
    expect(walletTradeFits('home')).toBe(false);
    // The frame of the sign-in states follows the same predicate.
    expect(walletTradeFrame('buy', { content: <p>x</p> }) !== undefined).toBe(fits);
  });
});

describe('WalletTrade', () => {
  const original = FeatureFlags.walletBuyFlow;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(() => {
    FeatureFlags.walletBuyFlow = original;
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

  // After the spinner case: React.lazy keeps the module it loaded, so a buy rendered before would show no spinner there.
  it('shows the app buy form with walletTradePages off and walletBuyFlow on', async () => {
    const pages = FeatureFlags.walletTradePages;
    FeatureFlags.walletTradePages = false;
    FeatureFlags.walletBuyFlow = true;
    try {
      render(<WalletTrade kind="buy" blockchain="Bitcoin" onDone={jest.fn()} onBusy={jest.fn()} />);
      expect(await screen.findByTestId('buy-screen')).toBeInTheDocument();
      expect(mockFlowProps).not.toHaveBeenCalled();
    } finally {
      FeatureFlags.walletTradePages = pages;
    }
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
    'shows the app sell form in wallet mode on the mainnet chain it is given (switch walletBuyFlow %p)',
    async (on) => {
      FeatureFlags.walletBuyFlow = on;
      const onDone = jest.fn();
      const onBusy = jest.fn();
      render(<WalletTrade kind="sell" blockchain="Bitcoin" onDone={onDone} onBusy={onBusy} />);
      expect(await screen.findByTestId('sell-screen')).toBeInTheDocument();
      expect(mockSellProps).toHaveBeenLastCalledWith({ wallet: { blockchain: 'Bitcoin', onDone, onBusy } });
      expect(mockBuyProps).not.toHaveBeenCalled();
      expect(mockFlowProps).not.toHaveBeenCalled();
    },
  );
});
