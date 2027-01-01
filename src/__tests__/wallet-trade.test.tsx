const mockBuyProps = jest.fn();
const mockSellProps = jest.fn();
const mockFlowProps = jest.fn();
const mockSellFlowProps = jest.fn();

jest.mock('@dfx.swiss/react', () => ({}));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="trade-loading" />,
}));
// Read only by the notice of a failed load of a flow's code (wallet-trade-code-failed.test.tsx).
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_: string, key: string) => key }),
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
// The flow's module: the form as a stand-in, and the frame of its sign-in states as it is (the module hands it on from
// wallet-trade-kit).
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
  default: (props: unknown) => {
    mockSellFlowProps(props);
    return <div data-testid="wallet-sell-flow" />;
  },
  TradeSignInFrame: jest.requireActual('../components/home/wallet-trade-kit/sign-in-frame').TradeSignInFrame,
}));
const mockSwapPageProps = jest.fn();
jest.mock('../components/home/wallet-swap/wallet-swap-page', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockSwapPageProps(props);
    return <div data-testid="wallet-swap-page" />;
  },
  TradeSignInFrame: jest.requireActual('../components/home/wallet-trade-kit/sign-in-frame').TradeSignInFrame,
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  WalletBuyPreload,
  walletBuyFlowCode,
  walletSellFlowCode,
  WalletSwap,
  walletSwapHeld,
  WalletTrade,
  walletTradeFits,
  walletTradeFrame,
} from '../components/home/wallet-trade';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { dropKeptSwapPayment, keepSwapPayment, type OpenPasskey } from '../components/home/wallet/passkey-session';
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

// The code of the wallet's own bank purchase loads as soon as /wallet/buy with it is the page (REVIEW.md, response
// times: no page requests its code after its data), not when the desk renders the page after its gates; on any other
// page, with the switch off, or outside a router, it does not.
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

// The frame is part of the flow's code and comes with it (the sign-in frames of wallet-trade.tsx): the cases wait for
// it.
describe('walletTradeFrame', () => {
  // First of the cases that render the frame: React.lazy keeps the module once it has it.
  // The frame asks for the flow's code through the flow's one loader (the request WalletBuyPreload starts on the page).
  it('shows nothing in the place of the frame until its code is there, never the state without its frame', async () => {
    setSwitches(true);
    const load = jest.spyOn(walletBuyFlowCode, 'load');
    const view = render(<>{walletTradeFrame('buy', { content: <p>Connecting</p>, testId: 'pending' })}</>);
    expect(load).toHaveBeenCalledTimes(1);
    expect(view.container).toBeEmptyDOMElement();
    expect(screen.queryByText('Connecting')).not.toBeInTheDocument();
    const fit = await screen.findByTestId('pending');
    expect(fit).toHaveClass('wtk-fit');
    expect(fit).toContainElement(screen.getByText('Connecting'));
    load.mockRestore();
  });

  it('frames the sign-in states of the bank purchase in its fitted screen, the content on top', async () => {
    setSwitches(true);
    const onClick = jest.fn();
    const failed = walletTradeFrame('buy', {
      content: <p>DFX could not be reached</p>,
      action: { label: 'Try again', disabled: false, onClick },
      testId: 'passkey-trade-dfx',
    });
    const view = render(<>{failed}</>);
    const fit = await screen.findByTestId('passkey-trade-dfx');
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
    expect(await screen.findByTestId('pending')).toHaveAttribute('data-top', 'true');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByTestId('pending').querySelector('.wtk-actions')).toBeEmptyDOMElement();
  });

  it('keeps a disabled Try again disabled', async () => {
    setSwitches(true);
    const onClick = jest.fn();
    render(
      <>{walletTradeFrame('buy', { content: <p>x</p>, action: { label: 'Try again', disabled: true, onClick } })}</>,
    );
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeDisabled();
  });

  // One frame for every state of the page: a state that follows another (waiting, then failed) keeps the frame.
  it('keeps the frame when the state in it changes', async () => {
    setSwitches(true);
    const view = render(<>{walletTradeFrame('buy', { content: <p>Connecting</p>, testId: 'pending' })}</>);
    const fit = await screen.findByTestId('pending');
    view.rerender(
      <>
        {walletTradeFrame('buy', {
          content: <p>DFX could not be reached</p>,
          action: { label: 'Try again', disabled: false, onClick: jest.fn() },
          testId: 'failed',
        })}
      </>,
    );
    expect(screen.getByTestId('failed')).toBe(fit);
    expect(fit).toContainElement(screen.getByRole('button', { name: 'Try again' }));
  });

  it.each([
    ['sell', true],
    ['referral', true],
    ['buy', false],
  ] as const)('frames nothing and requests no code for %s with walletBuyFlow %p', (page, on) => {
    setSwitches(on);
    const load = jest.spyOn(walletBuyFlowCode, 'load');
    expect(walletTradeFrame(page, { content: <p>x</p> })).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    load.mockRestore();
  });

  // The frame of the sale comes with the sale's own code, never with the purchase's.
  it('frames the sign-in states of the bank sale the same way with walletSellFlow on', async () => {
    setSwitches(false, true, true);
    const load = jest.spyOn(walletSellFlowCode, 'load');
    const buy = jest.spyOn(walletBuyFlowCode, 'load');
    const view = render(<>{walletTradeFrame('sell', { content: <p>Connecting</p>, testId: 'pending' })}</>);
    expect(load).toHaveBeenCalledTimes(1);
    expect(view.container).toBeEmptyDOMElement();
    const fit = await screen.findByTestId('pending');
    expect(fit).toHaveClass('wtk-fit');
    expect(fit).toHaveAttribute('data-top', 'true');
    expect(fit).toContainElement(screen.getByText('Connecting'));
    // The purchase keeps its own switch.
    expect(walletTradeFrame('buy', { content: <p>x</p> })).toBeUndefined();
    expect(buy).not.toHaveBeenCalled();
    load.mockRestore();
    buy.mockRestore();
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
      const load = jest.spyOn(walletSellFlowCode, 'load');
      expect(walletTradeFits('sell')).toBe(fits);
      expect(walletTradeFits('buy')).toBe(false);
      expect(walletTradeFits('home')).toBe(false);
      expect(walletTradeFrame('sell', { content: <p>x</p> }) !== undefined).toBe(fits);
      // The frame is an element that requests the sale's code only when it renders.
      expect(load).not.toHaveBeenCalled();
      load.mockRestore();
    },
  );
});

// wallet-trade-kit (the fit code and its style sheet) and the flows belong to the flows' code alone: the wallet's own
// module loads none of them, neither when it is loaded nor for a page it does not fit, so with walletBuyFlow (and the
// sale's walletSellFlow) off the wallet never requests them. Read in a module registry of its own, where every module
// of the kit reports its loading.
describe('the code of wallet-trade-kit', () => {
  it('is loaded neither with the wallet module nor with the flows off, only by the frame that shows', () => {
    const loaded = jest.fn();
    jest.isolateModules(() => {
      jest.doMock('../components/home/wallet-trade-kit/wallet-trade-kit.css', () => {
        loaded('wallet-trade-kit.css');
        return {};
      });
      for (const part of ['fit-screen', 'sign-in-frame', 'trade-parts', 'trade-icons', 'rate-disclosure']) {
        jest.doMock(`../components/home/wallet-trade-kit/${part}`, () => {
          loaded(part);
          return {};
        });
      }
      jest.doMock('../components/home/wallet-buy/wallet-buy-flow', () => {
        loaded('wallet-buy-flow');
        return { __esModule: true, default: () => null, TradeSignInFrame: () => null };
      });
      jest.doMock('../components/home/wallet-sell/wallet-sell-flow', () => {
        loaded('wallet-sell-flow');
        return { __esModule: true, default: () => null, TradeSignInFrame: () => null };
      });
      /* eslint-disable @typescript-eslint/no-var-requires */
      const trade = require('../components/home/wallet-trade') as typeof import('../components/home/wallet-trade');
      const flags = (require('../config/feature-flags') as typeof import('../config/feature-flags')).FeatureFlags;
      /* eslint-enable @typescript-eslint/no-var-requires */
      const load = jest.spyOn(trade.walletBuyFlowCode, 'load');
      const loadSale = jest.spyOn(trade.walletSellFlowCode, 'load');

      // The wallet's module itself.
      expect(loaded).not.toHaveBeenCalled();

      // The flows off (walletBuyFlow, and walletTradePages without which it does not count; the sale's own switch off
      // as well): no frame, no request.
      flags.walletSellFlow = false;
      for (const [pages, flow] of [
        [true, false],
        [false, true],
        [false, false],
      ]) {
        flags.walletTradePages = pages;
        flags.walletBuyFlow = flow;
        expect(trade.walletTradeFits('buy')).toBe(false);
        expect(trade.walletTradeFrame('buy', { content: <p>x</p> })).toBeUndefined();
        expect(trade.walletTradeFrame('sell', { content: <p>x</p> })).toBeUndefined();
      }
      expect(load).not.toHaveBeenCalled();
      expect(loadSale).not.toHaveBeenCalled();
      expect(loaded).not.toHaveBeenCalled();

      // The flow on: the frame is an element that requests the code only when it renders.
      flags.walletTradePages = true;
      flags.walletBuyFlow = true;
      expect(trade.walletTradeFrame('buy', { content: <p>x</p> })).toBeDefined();
      expect(trade.walletTradeFrame('sell', { content: <p>x</p> })).toBeUndefined();
      flags.walletSellFlow = true;
      expect(trade.walletTradeFrame('sell', { content: <p>x</p> })).toBeDefined();
      expect(load).not.toHaveBeenCalled();
      expect(loadSale).not.toHaveBeenCalled();
      expect(loaded).not.toHaveBeenCalled();
    });
  });
});

// What the desk asks through its slot `heldSwap` (WalletHeldSwapSlot of passkey-desk.tsx): the guard of the swap, which
// names a payment in the tab's storage, stays outside the wallet folder.
describe('walletSwapHeld', () => {
  const KEY = 'dfx.wallet.swap.payment';
  const asset = (id: string) => ({ id, symbol: 'BTC', network: 'bitcoin', decimals: 8, dfxAssetId: 1 });
  const session: OpenPasskey = { token: 'held', bitcoinNetwork: 'regtest', accountId: 'account-1' };

  afterEach(() => {
    window.sessionStorage.removeItem(KEY);
    dropKeptSwapPayment(session);
  });

  it('holds nothing without a session or without a payment', () => {
    expect(walletSwapHeld(undefined)).toBe(false);
    expect(walletSwapHeld(session)).toBe(false);
  });

  it('holds the payment in the memory of the tab', () => {
    keepSwapPayment(session, { failure: new Error('submit') });
    expect(walletSwapHeld(session)).toBe(true);
    expect(walletSwapHeld({ ...session, token: 'other', accountId: 'account-2' })).toBe(false);
  });

  it('holds the payment a reload of the tab left behind, for its own account only', () => {
    window.sessionStorage.setItem(
      KEY,
      JSON.stringify({
        account: 'account-1',
        prepareId: 'prepare-1',
        txid: 'txid-1',
        pair: { source: asset('btc'), target: asset('lightning') },
        order: { amount: 0.001, estimatedAmount: 0.00099 },
      }),
    );
    expect(walletSwapHeld({ ...session, token: 'other', accountId: 'account-2' })).toBe(false);
    expect(walletSwapHeld(session)).toBe(true);
  });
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

  // The tests' runtime override of walletBuyFlow (walletBuyFlowOn of feature-flags.ts) switches the fitted page, the
  // frame of its sign-in states and its preload off together (its form: the last case of WalletTrade below).
  it('follows the runtime override that switches walletBuyFlow off', () => {
    setSwitches(true);
    window.__dfxWalletBuyFlowOff = true;
    const load = jest.spyOn(walletBuyFlowCode, 'load');
    try {
      expect(walletTradeFits('buy')).toBe(false);
      expect(walletTradeFrame('buy', { content: <p>x</p> })).toBeUndefined();
      render(
        <MemoryRouter initialEntries={['/wallet/buy']}>
          <WalletBuyPreload />
        </MemoryRouter>,
      );
      expect(load).not.toHaveBeenCalled();
    } finally {
      delete window.__dfxWalletBuyFlowOff;
      load.mockRestore();
    }
  });
});

// The swap page of the wallet has no switch of the app: its frame and its page come with its own code, whatever the
// switches of buy and sell say.
describe('WalletSwap', () => {
  const actions = { pairs: [], order: jest.fn(), onDone: jest.fn(), onBusy: jest.fn(), onVerify: jest.fn() };

  // First of the cases that load the code: React.lazy keeps the module once it has it.
  it('shows the spinner until its code is there, and the status alone in the glass design', async () => {
    const plain = render(<WalletSwap {...actions} />);
    expect(screen.getByTestId('trade-loading')).toBeInTheDocument();
    plain.unmount();
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <WalletSwap {...actions} />
      </GlassDesignContext.Provider>,
    );
    expect(screen.queryByTestId('trade-loading')).not.toBeInTheDocument();
    expect(await screen.findByTestId('wallet-swap-page')).toBeInTheDocument();
    expect(mockSwapPageProps).toHaveBeenLastCalledWith(actions);
  });

  it.each([true, false])('fits the screen and frames its sign-in with buy and sell %p', async (on) => {
    setSwitches(on, on, on);
    const buy = jest.spyOn(walletBuyFlowCode, 'load');
    expect(walletTradeFits('swap')).toBe(true);
    render(<>{walletTradeFrame('swap', { content: <p>Connecting</p>, testId: 'pending' })}</>);
    const fit = await screen.findByTestId('pending');
    expect(fit).toHaveClass('wtk-fit');
    expect(fit).toContainElement(screen.getByText('Connecting'));
    expect(buy).not.toHaveBeenCalled();
    buy.mockRestore();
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
    const trade = <WalletTrade kind="buy" blockchain="Bitcoin" onDone={onDone} onBusy={onBusy} onHolding={onHolding} />;
    // Until its code is there: the spinner of the app's form.
    const plain = render(trade);
    expect(screen.getByTestId('trade-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-trade-code-pending')).not.toBeInTheDocument();
    plain.unmount();
    // Glass design: no spinner in the form's place, only the status, which the style sheet shows after a moment.
    const glass = render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>{trade}</GlassDesignContext.Provider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading offer');
    expect(screen.getByRole('status')).toHaveClass('passkey-code-pending');
    expect(screen.queryByTestId('trade-loading')).not.toBeInTheDocument();
    expect(await screen.findByTestId('wallet-buy-flow')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-trade-code-pending')).not.toBeInTheDocument();
    expect(mockFlowProps).toHaveBeenLastCalledWith({ blockchain: 'Bitcoin', onDone, onBusy, onHolding });
    // The same flow without the glass design.
    glass.unmount();
    mockFlowProps.mockClear();
    render(trade);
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

  it("hands the EVM side to the wallet's own flows only, never to the forms of the app", async () => {
    const evm = { address: '0xe0', networks: ['Ethereum'], signLogin: jest.fn() };
    const handlers = { onDone: jest.fn(), onBusy: jest.fn(), onHolding: jest.fn() };
    const trade = (kind: 'buy' | 'sell') => (
      <WalletTrade kind={kind} blockchain="Bitcoin" {...handlers} evm={evm as never} />
    );
    setSwitches(true, true, true);
    const own = render(
      <>
        {trade('buy')}
        {trade('sell')}
      </>,
    );
    expect(await screen.findByTestId('wallet-buy-flow')).toBeInTheDocument();
    expect(await screen.findByTestId('wallet-sell-flow')).toBeInTheDocument();
    expect(mockFlowProps).toHaveBeenLastCalledWith(expect.objectContaining({ evm }));
    expect(mockSellFlowProps).toHaveBeenLastCalledWith(expect.objectContaining({ evm }));
    own.unmount();

    setSwitches(false);
    render(
      <>
        {trade('buy')}
        {trade('sell')}
      </>,
    );
    expect(await screen.findByTestId('buy-screen')).toBeInTheDocument();
    expect(await screen.findByTestId('sell-screen')).toBeInTheDocument();
    for (const props of [mockBuyProps, mockSellProps]) {
      expect(JSON.stringify(props.mock.calls)).not.toContain('0xe0');
    }
  });

  it('shows the app buy form with both switches on while the runtime override switches walletBuyFlow off', async () => {
    setSwitches(true);
    window.__dfxWalletBuyFlowOff = true;
    try {
      render(
        <WalletTrade kind="buy" blockchain="Bitcoin" onDone={jest.fn()} onBusy={jest.fn()} onHolding={jest.fn()} />,
      );
      expect(await screen.findByTestId('buy-screen')).toBeInTheDocument();
      expect(mockFlowProps).not.toHaveBeenCalled();
    } finally {
      delete window.__dfxWalletBuyFlowOff;
    }
  });
});
