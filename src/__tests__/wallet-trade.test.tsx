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

import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  WalletBuyPreload,
  walletBuyFlowCode,
  walletSellFlowCode,
  WalletTrade,
  walletTradeFits,
  walletTradeFrame,
} from '../components/home/wallet-trade';
import { FeatureFlags } from '../config/feature-flags';

// The frame of the sign-in states of /wallet/buy (WalletTradeFrameSlot of passkey-desk.tsx): the FitScreen of the
// wallet's own bank purchase, the content on top and Try again pinned as the main button; nothing for another page or
// with walletBuyFlow off.
// Every case sets the switches the predicate reads (walletTradePages, walletBuyFlow and walletSellFlow) itself, never
// relying on the values loc.json gives Jest, and puts them back afterwards. The sale is off unless a case names it.
const SWITCHES = {
  pages: FeatureFlags.walletTradePages,
  flow: FeatureFlags.walletBuyFlow,
  sell: FeatureFlags.walletSellFlow,
};

function setSwitches(flow: boolean, pages = true, sell = false): void {
  FeatureFlags.walletTradePages = pages;
  FeatureFlags.walletBuyFlow = flow;
  FeatureFlags.walletSellFlow = sell;
}

afterEach(() => {
  FeatureFlags.walletTradePages = SWITCHES.pages;
  FeatureFlags.walletBuyFlow = SWITCHES.flow;
  FeatureFlags.walletSellFlow = SWITCHES.sell;
  delete window.__dfxWalletSellFlowOff;
});

// The code of the wallet's own bank purchase loads as soon as /wallet/buy with it is the page (REVIEW.md, 100 ms: no
// page requests its code after its data), not when the desk renders the page after its gates; on any other page, with
// the switch off, or outside a router, it does not.
describe('WalletBuyPreload', () => {
  function renderAt(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <WalletBuyPreload />
      </MemoryRouter>,
    );
  }

  // The page as the wallet reads it (walletPage): the router opens /Wallet/Buy and /wallet/buy/ as the same page.
  it.each(['/wallet/buy', '/Wallet/Buy', '/wallet/buy/'])(
    'loads the code of the bank purchase on %s with walletBuyFlow on',
    async (path) => {
      setSwitches(true);
      const load = jest.spyOn(walletBuyFlowCode, 'load');
      renderAt(path);
      expect(load).toHaveBeenCalledTimes(1);
      await act(async () => undefined);
      load.mockRestore();
    },
  );

  it.each([
    ['another page', '/wallet/sell', true],
    ['the switch off', '/wallet/buy', false],
  ])('loads nothing for %s', (_, path, flow) => {
    setSwitches(flow);
    const load = jest.spyOn(walletBuyFlowCode, 'load');
    renderAt(path);
    expect(load).not.toHaveBeenCalled();
    load.mockRestore();
  });

  it('loads nothing outside a router, and a failed load changes nothing', async () => {
    setSwitches(true);
    const load = jest.spyOn(walletBuyFlowCode, 'load').mockRejectedValue(new Error('offline'));
    const { container } = render(<WalletBuyPreload />);
    expect(container).toBeEmptyDOMElement();
    expect(load).not.toHaveBeenCalled();
    renderAt('/wallet/buy');
    await act(async () => undefined);
    expect(load).toHaveBeenCalledTimes(1);
    load.mockRestore();
  });

  // The wallet's own bank sale the same way: its code loads as soon as /wallet/sell with it is the page.
  it.each(['/wallet/sell', '/Wallet/Sell', '/wallet/sell/'])(
    'loads the code of the bank sale on %s with walletSellFlow on, and not the purchase',
    async (path) => {
      setSwitches(true, true, true);
      const load = jest.spyOn(walletSellFlowCode, 'load');
      const buy = jest.spyOn(walletBuyFlowCode, 'load');
      renderAt(path);
      expect(load).toHaveBeenCalledTimes(1);
      expect(buy).not.toHaveBeenCalled();
      await act(async () => undefined);
      load.mockRestore();
      buy.mockRestore();
    },
  );

  it.each([
    ['another page', '/wallet/buy', true, true, false],
    ['the switch off', '/wallet/sell', false, true, false],
    ['walletTradePages off', '/wallet/sell', true, false, false],
    ['the runtime switch-off', '/wallet/sell', true, true, true],
  ])('loads no code of the sale for %s', (_, path, sell, pages, off) => {
    setSwitches(false, pages, sell);
    if (off) window.__dfxWalletSellFlowOff = true;
    const load = jest.spyOn(walletSellFlowCode, 'load');
    renderAt(path);
    expect(load).not.toHaveBeenCalled();
    load.mockRestore();
  });

  it('changes nothing when the code of the sale fails to load', async () => {
    setSwitches(false, true, true);
    const load = jest.spyOn(walletSellFlowCode, 'load').mockRejectedValue(new Error('offline'));
    renderAt('/wallet/sell');
    await act(async () => undefined);
    expect(load).toHaveBeenCalledTimes(1);
    load.mockRestore();
  });
});

describe('walletTradeFrame', () => {
  it('frames the sign-in states of the bank purchase in its fitted screen, the content on top', () => {
    setSwitches(true);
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
    setSwitches(true);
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
    setSwitches(on);
    expect(walletTradeFrame(page, { content: <p>x</p> })).toBeUndefined();
  });

  it('frames the sign-in states of the bank sale the same way with walletSellFlow on', () => {
    setSwitches(false, true, true);
    render(<>{walletTradeFrame('sell', { content: <p>Connecting</p>, testId: 'pending' })}</>);
    expect(screen.getByTestId('pending')).toHaveClass('wtk-fit');
    expect(screen.getByTestId('pending')).toHaveAttribute('data-top', 'true');
    // The purchase keeps its own switch.
    expect(walletTradeFrame('buy', { content: <p>x</p> })).toBeUndefined();
  });
});

// The fitted bank sale: /wallet/sell with walletTradePages and walletSellFlow, unless the runtime switch-off is set.
describe('walletTradeFits for the sale', () => {
  it.each([
    [true, true, false, true],
    [true, false, false, false],
    [false, true, false, false],
    [true, true, true, false],
  ])(
    'fits /wallet/sell with walletTradePages %p, walletSellFlow %p and the switch-off %p: %p',
    (pages, sell, off, fits) => {
      setSwitches(false, pages, sell);
      if (off) window.__dfxWalletSellFlowOff = true;
      expect(walletTradeFits('sell')).toBe(fits);
      expect(walletTradeFits('buy')).toBe(false);
      expect(walletTradeFits('home')).toBe(false);
      expect(walletTradeFrame('sell', { content: <p>x</p> }) !== undefined).toBe(fits);
    },
  );
});

// One predicate for the fitted bank purchase: the desk's page (handed in as fitsTrade) and the frame of its sign-in
// states. walletBuyFlow counts only with walletTradePages.
describe('walletTradeFits', () => {
  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
    [false, false, false],
  ])('fits /wallet/buy with walletTradePages %p and walletBuyFlow %p: %p', (tradePages, buyFlow, fits) => {
    setSwitches(buyFlow, tradePages);
    expect(walletTradeFits('buy')).toBe(fits);
    expect(walletTradeFits('sell')).toBe(false);
    expect(walletTradeFits('home')).toBe(false);
    // The frame of the sign-in states follows the same predicate.
    expect(walletTradeFrame('buy', { content: <p>x</p> }) !== undefined).toBe(fits);
  });
});

describe('WalletTrade', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows the app buy form in wallet mode on the regtest chain it is given, with a spinner while it loads (switch walletBuyFlow off)', async () => {
    setSwitches(false);
    const onDone = jest.fn();
    const onBusy = jest.fn();
    render(
      <WalletTrade kind="buy" blockchain="BitcoinRegtest" onDone={onDone} onBusy={onBusy} onHolding={jest.fn()} />,
    );
    expect(screen.getByTestId('trade-loading')).toBeInTheDocument();
    expect(await screen.findByTestId('buy-screen')).toBeInTheDocument();
    expect(mockBuyProps).toHaveBeenLastCalledWith({ wallet: { blockchain: 'BitcoinRegtest', onDone, onBusy } });
    expect(mockSellProps).not.toHaveBeenCalled();
    expect(mockFlowProps).not.toHaveBeenCalled();
  });

  // After the spinner case: React.lazy keeps the module it loaded, so a buy rendered before would show no spinner there.
  it('shows the app buy form with walletTradePages off and walletBuyFlow on', async () => {
    setSwitches(true, false);
    render(<WalletTrade kind="buy" blockchain="Bitcoin" onDone={jest.fn()} onBusy={jest.fn()} onHolding={jest.fn()} />);
    expect(await screen.findByTestId('buy-screen')).toBeInTheDocument();
    expect(mockFlowProps).not.toHaveBeenCalled();
  });

  it("shows the wallet's own two-step bank purchase on the chain it is given (switch walletBuyFlow on)", async () => {
    setSwitches(true);
    const onDone = jest.fn();
    const onBusy = jest.fn();
    const onHolding = jest.fn();
    render(<WalletTrade kind="buy" blockchain="Bitcoin" onDone={onDone} onBusy={onBusy} onHolding={onHolding} />);
    expect(await screen.findByTestId('wallet-buy-flow')).toBeInTheDocument();
    expect(mockFlowProps).toHaveBeenLastCalledWith({ blockchain: 'Bitcoin', onDone, onBusy, onHolding });
    expect(mockBuyProps).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'shows the app sell form in wallet mode on the mainnet chain it is given (switch walletBuyFlow %p)',
    async (on) => {
      setSwitches(on);
      const onDone = jest.fn();
      const onBusy = jest.fn();
      render(<WalletTrade kind="sell" blockchain="Bitcoin" onDone={onDone} onBusy={onBusy} onHolding={jest.fn()} />);
      expect(await screen.findByTestId('sell-screen')).toBeInTheDocument();
      expect(mockSellProps).toHaveBeenLastCalledWith({ wallet: { blockchain: 'Bitcoin', onDone, onBusy } });
      expect(mockBuyProps).not.toHaveBeenCalled();
      expect(mockFlowProps).not.toHaveBeenCalled();
      expect(mockSellFlowProps).not.toHaveBeenCalled();
    },
  );

  // Switch walletSellFlow off: /wallet/sell is the app's sell form in the page, exactly as before the switch existed.
  it.each([
    ['walletSellFlow off', true, false, false],
    ['walletTradePages off', false, true, false],
    ['the runtime switch-off', true, true, true],
  ])('shows the app sell form in wallet mode with %s', async (_, pages, sell, off) => {
    setSwitches(true, pages, sell);
    if (off) window.__dfxWalletSellFlowOff = true;
    const onDone = jest.fn();
    const onBusy = jest.fn();
    render(<WalletTrade kind="sell" blockchain="Bitcoin" onDone={onDone} onBusy={onBusy} onHolding={jest.fn()} />);
    expect(await screen.findByTestId('sell-screen')).toBeInTheDocument();
    expect(mockSellProps).toHaveBeenLastCalledWith({ wallet: { blockchain: 'Bitcoin', onDone, onBusy } });
    expect(mockSellFlowProps).not.toHaveBeenCalled();
  });

  it("shows the wallet's own two-step bank sale on the chain it is given (switch walletSellFlow on)", async () => {
    setSwitches(false, true, true);
    const onDone = jest.fn();
    const onBusy = jest.fn();
    render(<WalletTrade kind="sell" blockchain="Bitcoin" onDone={onDone} onBusy={onBusy} onHolding={jest.fn()} />);
    expect(await screen.findByTestId('wallet-sell-flow')).toBeInTheDocument();
    expect(mockSellFlowProps).toHaveBeenLastCalledWith({ blockchain: 'Bitcoin', onDone, onBusy });
    expect(mockSellProps).not.toHaveBeenCalled();
    expect(mockBuyProps).not.toHaveBeenCalled();
    expect(mockFlowProps).not.toHaveBeenCalled();
  });
});
