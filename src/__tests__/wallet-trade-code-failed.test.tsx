const mockFlowProps = jest.fn();

jest.mock('@dfx.swiss/react', () => ({}));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="trade-loading" />,
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_: string, key: string) => key }),
}));
jest.mock('../screens/buy.screen', () => ({ __esModule: true, default: () => <div data-testid="buy-screen" /> }));
jest.mock('../screens/sell.screen', () => ({ __esModule: true, default: () => <div data-testid="sell-screen" /> }));
jest.mock('../components/home/wallet-buy/wallet-buy-flow', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockFlowProps(props);
    return <div data-testid="wallet-buy-flow" />;
  },
  TradeSignInFrame: jest.requireActual('../components/home/wallet-trade-kit/sign-in-frame').TradeSignInFrame,
}));
jest.mock('../components/home/wallet-sell/wallet-sell-flow', () => ({
  __esModule: true,
  default: () => <div data-testid="wallet-sell-flow" />,
  TradeSignInFrame: jest.requireActual('../components/home/wallet-trade-kit/sign-in-frame').TradeSignInFrame,
}));
const mockSwapProps = jest.fn();
jest.mock('../components/home/wallet-swap/wallet-swap-page', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockSwapProps(props);
    return <div data-testid="wallet-swap-page" />;
  },
  TradeSignInFrame: jest.requireActual('../components/home/wallet-trade-kit/sign-in-frame').TradeSignInFrame,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import {
  walletBuyFlowCode,
  walletSellFlowCode,
  WalletSwap,
  walletSwapPageCode,
  WalletTrade,
  walletTradeFrame,
} from '../components/home/wallet-trade';
import { FeatureFlags } from '../config/feature-flags';

// A failed load of a flow's code (the chunk of wallet-buy-flow or wallet-sell-flow) stays in the wallet's page: React
// keeps a failed lazy component for good, and the app has no boundary below the router's error screen. In a file of its
// own, so no case before it has loaded the code already (React.lazy keeps a module once it has it). Every case fails
// the first request and answers the next one.
const SWITCHES = {
  pages: FeatureFlags.walletTradePages,
  flow: FeatureFlags.walletBuyFlow,
  sell: FeatureFlags.walletSellFlow,
};

let errors: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  FeatureFlags.walletTradePages = true;
  FeatureFlags.walletBuyFlow = true;
  FeatureFlags.walletSellFlow = true;
  // React reports every error a boundary catches.
  errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  errors.mockRestore();
  FeatureFlags.walletTradePages = SWITCHES.pages;
  FeatureFlags.walletBuyFlow = SWITCHES.flow;
  FeatureFlags.walletSellFlow = SWITCHES.sell;
});

describe('walletTradeFrame when the code of the flow cannot be loaded', () => {
  it('shows the failed sign-in without the frame, and Try again asks for the code again', async () => {
    const load = jest.spyOn(walletBuyFlowCode, 'load').mockRejectedValueOnce(new Error('offline'));
    const onClick = jest.fn();
    const frame = () =>
      walletTradeFrame('buy', {
        content: <p role="alert">DFX could not be reached</p>,
        action: { label: 'Try again', disabled: false, onClick },
        testId: 'passkey-trade-dfx',
      });
    render(<>{frame()}</>);

    // The state itself, with its button, outside the fitted screen whose code and style sheet are not there.
    const state = await screen.findByTestId('passkey-trade-dfx');
    expect(state).not.toHaveClass('wtk-fit');
    expect(state).toContainElement(screen.getByRole('alert'));
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry).not.toHaveClass('wtk-primary');
    expect(load).toHaveBeenCalledTimes(1);

    // Try again runs the state's own action and requests the code again; this time it comes, and the frame with it.
    fireEvent.click(retry);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(2);
    await screen.findByText('DFX could not be reached', { selector: '.wtk-fit *' });
    expect(screen.getByTestId('passkey-trade-dfx')).toHaveClass('wtk-fit');
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveClass('wtk-primary');
    load.mockRestore();
  });

  it('shows a state without a button as it is, for the sale as well', async () => {
    const load = jest.spyOn(walletSellFlowCode, 'load').mockRejectedValueOnce(new Error('offline'));
    render(<>{walletTradeFrame('sell', { content: <p>Connecting</p>, testId: 'pending' })}</>);
    const state = await screen.findByTestId('pending');
    expect(state).not.toHaveClass('wtk-fit');
    expect(state).toContainElement(screen.getByText('Connecting'));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    load.mockRestore();
  });
});

describe('WalletTrade when the code of the flow cannot be loaded', () => {
  it('says that DFX could not be reached in the page, and Try again loads the flow', async () => {
    const load = jest.spyOn(walletBuyFlowCode, 'load').mockRejectedValueOnce(new Error('offline'));
    const onDone = jest.fn();
    const onBusy = jest.fn();
    const onHolding = jest.fn();
    render(<WalletTrade kind="buy" blockchain="Bitcoin" onDone={onDone} onBusy={onBusy} onHolding={onHolding} />);

    const failed = await screen.findByTestId('wallet-trade-code-failed');
    expect(screen.getByRole('alert')).toHaveTextContent('DFX could not be reached');
    expect(screen.getByRole('alert')).toHaveTextContent('Your wallet is fine. Try again in a moment.');
    expect(mockFlowProps).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('wallet-buy-flow')).toBeInTheDocument();
    expect(failed).not.toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
    expect(mockFlowProps).toHaveBeenLastCalledWith({ blockchain: 'Bitcoin', onDone, onBusy, onHolding });
    load.mockRestore();
  });

  it('lets an error of the flow itself go on to the app, not into the notice of a failed load', () => {
    // The code is there since the case before.
    mockFlowProps.mockImplementation(() => {
      throw new Error('broken flow');
    });
    const page = (
      <WalletTrade kind="buy" blockchain="Bitcoin" onDone={jest.fn()} onBusy={jest.fn()} onHolding={jest.fn()} />
    );
    try {
      expect(() => render(page)).toThrow('broken flow');
      expect(screen.queryByTestId('wallet-trade-code-failed')).not.toBeInTheDocument();
    } finally {
      mockFlowProps.mockReset();
    }
  });

  // After the case above, which needs the code of the buy: a failed load replaces the lazy components of every page.
  it('stays in the page on the swap page too, for its sign-in state and for the page itself', async () => {
    const load = jest.spyOn(walletSwapPageCode, 'load').mockRejectedValueOnce(new Error('offline'));
    const state = render(<>{walletTradeFrame('swap', { content: <p>Connecting</p>, testId: 'pending' })}</>);
    expect(await screen.findByTestId('pending')).not.toHaveClass('wtk-fit');
    state.unmount();

    load.mockRejectedValueOnce(new Error('offline'));
    const actions = { pairs: [], order: jest.fn(), onDone: jest.fn(), onBusy: jest.fn() };
    render(<WalletSwap {...actions} />);
    const failed = await screen.findByTestId('wallet-trade-code-failed');
    expect(mockSwapProps).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('wallet-swap-page')).toBeInTheDocument();
    expect(failed).not.toBeInTheDocument();
    expect(mockSwapProps).toHaveBeenLastCalledWith(actions);
    load.mockRestore();
  });
});
