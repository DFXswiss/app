// The browser's clipboard: the passkey wallet writes to it and says whether that worked (passkey-copy.ts).
const mockWriteText = jest.fn(async (_text: string) => undefined);
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mockWriteText } });
const mockShownQr: string[] = [];
// Texts a test wants to see in another language; every other text passes through.
const mockTranslations = new Map<string, string>();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      mockTranslations.get(text) ??
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  CopyButton: ({ onCopy }: { onCopy: () => void }) => (
    <button type="button" onClick={onCopy}>
      Copy
    </button>
  ),
}));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));
// The payment the page follows after its submit (passkey-payment-status.ts, with its own test).
let mockFollowed: { txid?: string };
let mockRow: Record<string, unknown> | undefined;
jest.mock('../components/home/wallet/passkey-payment-status', () => ({
  useSubmittedPayment: (txid: string | undefined) => {
    mockFollowed = { txid };
    return txid && mockRow;
  },
}));
jest.mock('react-qr-code', () => ({
  __esModule: true,
  default: ({ value, fgColor, bgColor }: { value: string; fgColor?: string; bgColor?: string }) => {
    mockShownQr.push(value);
    return (
      <svg data-testid="qr" data-fg={fgColor} data-bg={bgColor}>
        {value}
      </svg>
    );
  },
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { KeyRing } from '@dfx.swiss/wallet';
import { FeatureFlags } from '../config/feature-flags';
import { shortMiddle } from '../components/home/wallet/passkey-bitcoin';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import {
  PasskeyReceivePanel,
  PasskeySendPanel,
  acceptEnteredAddress,
  bindReceiveMain,
  bindSendStageFrame,
  paymentErrorText,
  cameraErrorState,
  cameraSupport,
  clearReceiveMainFrame,
  clearSendStageFrame,
  keepsPayment,
  keptFailure,
  readySendDone,
  receiveAddress,
  receiveMainStyle,
  scanFrameStale,
  sendStageMinHeight,
  type ResubmitPayment,
  type SendFees,
  type SendInput,
  type SendPayment,
  type SendProgress,
  type SendResult,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';

// These cases are the send amount in sats only, the position of the switch walletBtcAmount off;
// passkey-send-amount-unit.test.tsx covers the panel with it on. The fee choice is the one of the switch walletUltraFee
// off (Normal preselected); passkey-ultra-fee.test.tsx covers it on.
const btcAmountDefault = FeatureFlags.walletBtcAmount;
const ultraFeeDefault = FeatureFlags.walletUltraFee;
beforeAll(() => {
  FeatureFlags.walletBtcAmount = false;
  FeatureFlags.walletUltraFee = false;
});
afterAll(() => {
  FeatureFlags.walletBtcAmount = btcAmountDefault;
  FeatureFlags.walletUltraFee = ultraFeeDefault;
});

// wallet-api's answer as @dfx.swiss/core raises it: the code, and the message repeating it (M-14 shows the text
// of the code, never the message).
function coded(code: string, statusCode = 422): Error {
  return Object.assign(new Error(code), { statusCode, code });
}

// A valid regtest address: the panel checks the recipient against the wallet's network as it is entered.
const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const SHORT_ADDR = 'bcrt1qqqqq…qqdku202';
const FEES: SendFees = { rates: { fast: 9, normal: 4, slow: 1 } };
const INPUT: SendInput = { destination: ADDR, amount: '15000', feeRate: 'normal' };
const REVIEW: SendReview = { destination: ADDR, amount: 15000, fee: 141, feeRate: 4, change: 84859 };

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderSend(
  send: SendPayment,
  loadFees: () => Promise<SendFees> = async () => FEES,
  onDone: () => void = jest.fn(),
  extra?: Pick<
    Parameters<typeof PasskeySendPanel>[0],
    | 'onSell'
    | 'sellDisabled'
    | 'resubmit'
    | 'signing'
    | 'onLeave'
    | 'availableSats'
    | 'availableOnly'
    | 'reviewStatus'
    | 'reviewDetails'
    | 'settled'
    | 'sentStatus'
  >,
) {
  const view = render(
    <PasskeySendPanel loadFees={loadFees} send={send} onDone={onDone} network="regtest" {...extra} />,
  );
  await act(async () => undefined);
  return { ...view, onDone };
}

function enterAmount(destination: string, amount: string): void {
  fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
  const dialog = screen.getByRole('dialog', { name: 'Enter address' });
  fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: destination } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
  if (amount !== '') fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: amount } });
}

describe('receiveAddress', () => {
  it("derives each family from the ring and Bitcoin only at wallet-api's answered index", () => {
    const keys = {
      evm: () => ({ address: '0xevm' }),
      bitcoinAddress: (_account: number, index: number) => ({ address: `bcrt1q${index}` }),
    } as unknown as KeyRing;
    expect(receiveAddress(keys, 'evm')).toBe('0xevm');
    expect(() => receiveAddress(keys, 'bitcoin')).toThrow('The receive address is not known yet.');
    expect(receiveAddress(keys, 'bitcoin', 0)).toBe('bcrt1q0');
    expect(receiveAddress(keys, 'bitcoin', 4)).toBe('bcrt1q4');
  });

  // The Spark address comes from wallet-api's receive answer. A caller that still asks for the family (the type
  // refuses it) gets no address of the Spark identity: the device-derived one is the mainnet form.
  it('derives no Spark address on the device', () => {
    const sparkIdentity = jest.fn(() => ({ address: 'spark1x' }));
    const keys = {
      evm: () => ({ address: '0xevm' }),
      sparkIdentity,
      bitcoinAddress: (_account: number, index: number) => ({ address: `bcrt1q${index}` }),
    } as unknown as KeyRing;
    expect(() => receiveAddress(keys, 'spark' as never)).toThrow('The receive address is not known yet.');
    expect(sparkIdentity).not.toHaveBeenCalled();
  });
});

describe('PasskeyReceivePanel', () => {
  const previousShare = Object.getOwnPropertyDescriptor(navigator, 'share');

  afterEach(() => {
    mockWriteText.mockClear();
    if (previousShare) Object.defineProperty(navigator, 'share', previousShare);
    else Reflect.deleteProperty(navigator, 'share');
  });

  it('opens the only family immediately, groups the full address and lets the user copy it', async () => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    const address = 'bcrt1qreceive123';
    const onBuy = jest.fn();
    const view = render(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin Regtest"
        readReceive={() => address}
        onReceiveError={jest.fn()}
        onBuy={onBuy}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Bitcoin Regtest' })).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', address);
    expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('bcrt1qreceive123');
    expect(screen.getByTestId('passkey-receive-address').children).toHaveLength(4);
    const qr = screen.getByTestId('qr');
    expect(qr).toHaveTextContent(address);
    expect(qr).toHaveAttribute('data-fg', '#072440');
    expect(qr).toHaveAttribute('data-bg', '#ffffff');
    expect(screen.getByTestId('passkey-receive-card')).toHaveClass('passkey-receive-card');
    const copy = screen.getByRole('button', { name: 'Copy' });
    expect(copy.parentElement).toHaveClass('justify-center');
    expect(copy.parentElement).toHaveAttribute('data-columns', '2');
    expect(copy.parentElement).not.toHaveClass('grid-cols-1');
    expect(copy).toHaveClass('passkey-receive-tile');
    expect(copy.style.width).toBe('');
    expect(copy.querySelector('svg')).toHaveClass('h-6', 'w-6');
    const bank = screen.getByRole('button', { name: 'Bank purchase' });
    expect(bank.querySelectorAll('svg')).toHaveLength(1);
    expect(bank.querySelector('path')).toHaveAttribute('d', 'M3 10l9-6 9 6M5 10v8M19 10v8M9 10v8M15 10v8M3 20h18');
    await act(async () => fireEvent.click(copy));
    expect(mockWriteText).toHaveBeenCalledWith(address);
    fireEvent.click(bank);
    expect(onBuy).toHaveBeenCalledTimes(1);
    view.rerender(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin Regtest"
        readReceive={() => address}
        onReceiveError={jest.fn()}
        onBuy={onBuy}
        buyDisabled
      />,
    );
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-receive-copy-status')).toHaveTextContent('Address copied');
    expect(screen.getByRole('button', { name: 'Bank purchase' })).toBeDisabled();
  });

  it('binds and clears the receive page against the supplied scrollport', () => {
    const scroll = document.createElement('div');
    Object.defineProperty(scroll, 'clientHeight', { configurable: true, value: 844 });
    scroll.getBoundingClientRect = () => receiveBox(0, 0, 390, 844);
    const view = render(
      <main>
        <PasskeyReceivePanel
          scrollRef={{ current: scroll }}
          families={['bitcoin']}
          bitcoinLabel="Bitcoin"
          readReceive={() => 'bcrt1qreceive'}
          onReceiveError={jest.fn()}
        />
      </main>,
    );
    const main = view.container.querySelector('main');
    expect(main?.style.height).toBe('820px');
    view.unmount();
    expect(main?.style.height).toBe('');
  });

  it('derives the open Bitcoin family again when its receive index changes', () => {
    let receiveIndex = 1;
    const readReceive = jest.fn(() => `bcrt1qreceive${receiveIndex}`);
    const props = {
      families: ['bitcoin' as const],
      bitcoinLabel: 'Bitcoin Regtest',
      readReceive,
      onReceiveError: jest.fn(),
    };
    const view = render(<PasskeyReceivePanel {...props} receiveIndex={receiveIndex} />);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1qreceive1');

    receiveIndex = 2;
    view.rerender(<PasskeyReceivePanel {...props} receiveIndex={receiveIndex} />);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1qreceive2');
    expect(readReceive).toHaveBeenCalledTimes(2);
  });

  it('never paints the previous address when the receive index changes', async () => {
    let index = 0;
    const addresses = ['bcrt1qpreviousindex', 'bcrt1qcurrentindex'];
    const readReceive = jest.fn(() => addresses[index]);
    const view = render(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin"
        receiveIndex={0}
        readReceive={readReceive}
        onReceiveError={jest.fn()}
      />,
    );
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', addresses[0]);
    mockShownQr.length = 0;
    index = 1;
    view.rerender(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin"
        receiveIndex={1}
        readReceive={readReceive}
        onReceiveError={jest.fn()}
      />,
    );
    expect(mockShownQr).not.toContain(addresses[0]);
    expect(mockShownQr).toContain(addresses[1]);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', addresses[1]);
    expect(screen.getByTestId('qr')).toHaveTextContent(addresses[1]);
    expect(screen.queryByText(addresses[0])).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy' })));
    expect(mockWriteText).toHaveBeenCalledWith(addresses[1]);
  });

  it('shows no Bank purchase without a purchase to start (Bitcoin Onchain not offered)', () => {
    render(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin"
        readReceive={() => 'bc1address'}
        onReceiveError={jest.fn()}
      />,
    );
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bc1address');
    expect(screen.queryByRole('button', { name: 'Bank purchase' })).not.toBeInTheDocument();
  });

  it('keeps Bank purchase visible and disabled while no family is loaded', () => {
    render(
      <PasskeyReceivePanel
        families={[]}
        bitcoinLabel="Bitcoin"
        readReceive={() => 'bcrt1qunused'}
        onReceiveError={jest.fn()}
        onBuy={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Bank purchase' })).toBeDisabled();
    expect(screen.queryByTestId('passkey-receive-card')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
  });

  it('renders an empty derived address without inventing address groups', () => {
    render(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin"
        readReceive={() => ''}
        onReceiveError={jest.fn()}
        onBuy={jest.fn()}
      />,
    );
    expect(screen.getByTestId('passkey-receive-address')).toBeEmptyDOMElement();
    expect(screen.getByTestId('passkey-receive-qr').querySelector('svg')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bank purchase' }));
  });

  it('shares when the browser supports it', async () => {
    const share = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    render(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin"
        readReceive={() => 'bc1qshare'}
        onReceiveError={jest.fn()}
        onBuy={jest.fn()}
      />,
    );
    const shareButton = screen.getByRole('button', { name: 'Share' });
    expect(shareButton).toHaveClass('bg-white', 'pt-[14px]');
    expect(shareButton.parentElement).toHaveClass('justify-center');
    expect(shareButton.parentElement).toHaveAttribute('data-columns', '3');
    expect(
      within(shareButton.parentElement as HTMLElement)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Copy', 'Share', 'Bank purchase']);
    fireEvent.click(shareButton);
    await waitFor(() => expect(share).toHaveBeenCalledWith({ text: 'bc1qshare' }));
    share.mockRejectedValueOnce(new Error('dismissed'));
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => undefined);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('lets the user choose among several families and reports a failed derivation', () => {
    const onReceiveError = jest.fn();
    const readReceive = jest.fn().mockReturnValueOnce('bitcoin-address');
    readReceive.mockImplementation(() => {
      throw new Error('No bitcoin');
    });
    render(
      <PasskeyReceivePanel
        families={['bitcoin', 'spark']}
        spark={<p>Spark receive</p>}
        bitcoinLabel="Bitcoin"
        readReceive={readReceive}
        onReceiveError={onReceiveError}
        dfxUnreachable
        onBuy={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Bitcoin' }));
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bitcoin-address');
    expect(onReceiveError).toHaveBeenLastCalledWith(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Bitcoin' }));
    expect(readReceive).toHaveBeenCalledTimes(1);
    const reached = screen.getByTestId('passkey-receive-dfx');
    expect(reached).toHaveTextContent('DFX could not be reached');
    expect(
      screen.getByTestId('passkey-receive-card').compareDocumentPosition(reached) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByRole('button', { name: 'Bank purchase' })).toHaveTextContent('Bank purchase');
    fireEvent.click(screen.getByRole('button', { name: 'Lightning' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bitcoin' }));
    expect(onReceiveError).toHaveBeenLastCalledWith('Something went wrong. Your bitcoin is safe. Please try again.');
    expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
    const notice = screen.getByTestId('passkey-receive-dfx');
    expect(notice).toHaveTextContent('Your wallet is fine. Try again in a moment.');
    const bank = screen.getByRole('button', { name: 'Bank purchase' });
    expect(bank).toBeDisabled();
    expect(bank).toBeVisible();
    expect(notice.compareDocumentPosition(bank) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("shows wallet-api's Spark receive for the Spark family and derives no address for it", () => {
    const onReceiveError = jest.fn();
    const readReceive = jest.fn((family: string) => {
      if (family === 'bitcoin') throw new Error('No bitcoin');
      return `${family}-address`;
    });
    render(
      <PasskeyReceivePanel
        families={['bitcoin', 'spark']}
        bitcoinLabel="Bitcoin"
        readReceive={readReceive}
        onReceiveError={onReceiveError}
        spark={<div data-testid="spark-receive">invoice or address of wallet-api</div>}
        onBuy={jest.fn()}
      />,
    );
    // Nothing of Spark shows before the family is chosen.
    expect(screen.queryByTestId('spark-receive')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Bitcoin' }));
    expect(onReceiveError).toHaveBeenLastCalledWith('Something went wrong. Your bitcoin is safe. Please try again.');
    expect(screen.queryByTestId('spark-receive')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Lightning' }));
    expect(screen.getByTestId('spark-receive')).toHaveTextContent('invoice or address of wallet-api');
    // The error of the family shown before does not stay, and the device was not asked for a Spark address.
    expect(onReceiveError).toHaveBeenLastCalledWith(undefined);
    expect(readReceive).toHaveBeenCalledTimes(1);
    expect(readReceive).not.toHaveBeenCalledWith('spark');
    expect(screen.queryByTestId('passkey-receive-card')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bank purchase' })).toBeDisabled();
  });

  it('names the Spark family Spark where wallet-api offers only the network Spark', () => {
    render(
      <PasskeyReceivePanel
        families={['bitcoin', 'spark']}
        bitcoinLabel="Bitcoin"
        readReceive={() => 'bcrt1qaddress'}
        onReceiveError={jest.fn()}
        spark={<div data-testid="spark-receive">address of wallet-api</div>}
        sparkLabel="Spark"
      />,
    );
    expect(screen.getAllByRole('button', { pressed: false }).map((button) => button.textContent)).toEqual([
      'Bitcoin',
      'Spark',
    ]);
    expect(screen.queryByRole('button', { name: 'Lightning' })).toBeNull();
  });

  it('shows no Spark receive when the wallet gave none', () => {
    render(
      <PasskeyReceivePanel
        families={['spark']}
        bitcoinLabel="Bitcoin"
        readReceive={() => 'never'}
        onReceiveError={jest.fn()}
        onBuy={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('passkey-receive-card')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bank purchase' })).toBeDisabled();
  });

  it('keeps the active family among several families, then clears it when removed', () => {
    const props = {
      bitcoinLabel: 'Bitcoin',
      readReceive: (family: string) => `${family}-address`,
      onReceiveError: jest.fn(),
    };
    const view = render(<PasskeyReceivePanel {...props} families={['bitcoin']} />);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bitcoin-address');

    view.rerender(<PasskeyReceivePanel {...props} families={['bitcoin', 'spark']} />);

    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bitcoin-address');
    expect(screen.getByTestId('passkey-receive-qr')).toBeInTheDocument();

    view.rerender(<PasskeyReceivePanel {...props} families={['spark']} />);

    expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-receive-qr')).not.toBeInTheDocument();
  });
});

function receiveBox(left: number, top: number, width: number, height: number): DOMRect {
  return { x: left, y: top, left, top, right: left + width, bottom: top + height, width, height } as DOMRect;
}

function placeReceive(element: HTMLElement, left: number, top: number, width: number, height: number): void {
  element.getBoundingClientRect = () => receiveBox(left, top, width, height);
}

function setReceivePhone(phone: boolean): () => void {
  const previous = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: phone && query === '(max-width: 639px)',
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  return () => {
    window.matchMedia = previous;
  };
}

function withReceiveMetrics(marginTop: string, run: () => void): void {
  const original = window.getComputedStyle;
  window.getComputedStyle = ((element: Element) => {
    const node = element as HTMLElement;
    const style = original(element);
    const left = node.style?.paddingLeft ?? '';
    const right = node.style?.paddingRight ?? '';
    const paddingFallback =
      (left !== '' || right !== '') && (style.paddingLeft !== left || style.paddingRight !== right);
    const base = paddingFallback ? node.style : style;
    if (!node.classList.contains('receive-main-metrics')) return base;
    return new Proxy(base, {
      get(target, prop, receiver) {
        if (prop === 'marginTop') return marginTop;
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
      },
    });
  }) as typeof window.getComputedStyle;
  try {
    run();
  } finally {
    window.getComputedStyle = original;
  }
}

function framedReceive(pad: { left: string; right: string } | undefined): {
  scroll: HTMLDivElement;
  main: HTMLDivElement;
} {
  const scroll = document.createElement('div');
  const column = document.createElement('div');
  const main = document.createElement('div');
  main.classList.add('receive-main-metrics');
  if (pad) {
    column.className = 'p-5';
    column.style.paddingLeft = pad.left;
    column.style.paddingRight = pad.right;
  }
  scroll.appendChild(column);
  column.appendChild(main);
  return { scroll, main };
}

describe('receive scrollport frame', () => {
  it('bleeds a phone stage only when padded layout reaches the scrollport', () => {
    const restore = setReceivePhone(true);
    try {
      const { scroll, main } = framedReceive({ left: '20px', right: '20px' });
      placeReceive(scroll, 0, 0, 390, 844);
      placeReceive(main.parentElement as HTMLElement, 20, 0, 350, 844);
      placeReceive(main, 20, 0, 350, 100);
      withReceiveMetrics('-20px', () => {
        expect(receiveMainStyle(scroll, main)).toEqual({
          marginTop: '-20px',
          marginLeft: '-20px',
          marginRight: '-20px',
          width: '390px',
          height: '844px',
          maxWidth: 'none',
        });
      });
    } finally {
      restore();
    }
  });

  it('keeps the desk width and a 24px top inset on a wide page', () => {
    const restore = setReceivePhone(false);
    try {
      const { scroll, main } = framedReceive({ left: '20px', right: '20px' });
      placeReceive(scroll, 0, 0, 1280, 720);
      placeReceive(main.parentElement as HTMLElement, 360, 20, 560, 680);
      placeReceive(main, 360, 24, 560, 100);
      withReceiveMetrics('4px', () => {
        expect(receiveMainStyle(scroll, main)).toEqual({
          marginTop: '4px',
          marginLeft: '',
          marginRight: '',
          width: '',
          height: '696px',
          maxWidth: '',
        });
      });
    } finally {
      restore();
    }
  });

  it('cancels the phone top pull on a borderless layout and does not bleed', () => {
    const restore = setReceivePhone(true);
    try {
      const { scroll, main } = framedReceive(undefined);
      placeReceive(scroll, 0, 0, 390, 844);
      placeReceive(main.parentElement as HTMLElement, 0, 0, 390, 844);
      placeReceive(main, 0, -20, 390, 100);
      withReceiveMetrics('-20px', () => {
        const frame = receiveMainStyle(scroll, main);
        expect(frame.marginTop).toBe('0px');
        expect(frame.marginLeft).toBe('');
        expect(frame.width).toBe('');
        expect(frame.height).toBe('844px');
      });
    } finally {
      restore();
    }
  });

  it('does not bleed a borderless shell and still insets the desk top', () => {
    const restore = setReceivePhone(false);
    try {
      const { scroll, main } = framedReceive(undefined);
      placeReceive(scroll, 10, 0, 600, 700);
      placeReceive(main.parentElement as HTMLElement, 30, 0, 560, 700);
      placeReceive(main, 30, 4, 560, 100);
      withReceiveMetrics('4px', () => {
        expect(receiveMainStyle(scroll, main)).toEqual({
          marginTop: '24px',
          marginLeft: '',
          marginRight: '',
          width: '',
          height: '676px',
          maxWidth: '',
        });
      });
    } finally {
      restore();
    }
  });

  it('does not treat a narrow scrollport as a phone when the viewport is a desk', () => {
    const restore = setReceivePhone(false);
    try {
      const { scroll, main } = framedReceive({ left: '20px', right: '20px' });
      placeReceive(scroll, 0, 0, 390, 844);
      placeReceive(main.parentElement as HTMLElement, 20, 20, 350, 800);
      placeReceive(main, 20, 24, 350, 100);
      withReceiveMetrics('4px', () => {
        const frame = receiveMainStyle(scroll, main);
        expect(frame.width).toBe('');
        expect(frame.marginLeft).toBe('');
        expect(frame.marginTop).toBe('4px');
        expect(frame.height).toBe('820px');
      });
    } finally {
      restore();
    }
  });

  it('does not bleed when computed padding is not a positive length', () => {
    const restore = setReceivePhone(true);
    try {
      const { scroll, main } = framedReceive({ left: 'auto', right: 'auto' });
      placeReceive(scroll, 0, 0, 390, 844);
      placeReceive(main.parentElement as HTMLElement, 0, 0, 390, 844);
      placeReceive(main, 0, 0, 390, 100);
      withReceiveMetrics('0px', () => {
        const frame = receiveMainStyle(scroll, main);
        expect(frame.width).toBe('');
        expect(frame.marginLeft).toBe('');
        expect(frame.maxWidth).toBe('');
      });
    } finally {
      restore();
    }
  });

  it('does not bleed when the padded parent stops short of the scrollport', () => {
    const restore = setReceivePhone(true);
    try {
      const { scroll, main } = framedReceive({ left: '20px', right: '20px' });
      placeReceive(scroll, 0, 0, 390, 844);
      placeReceive(main.parentElement as HTMLElement, 40, 0, 300, 800);
      placeReceive(main, 40, 0, 300, 100);
      withReceiveMetrics('0px', () => {
        expect(receiveMainStyle(scroll, main).width).toBe('');
        expect(receiveMainStyle(scroll, main).marginLeft).toBe('');
      });
    } finally {
      restore();
    }
  });

  it('returns a disconnected cleanup when there is nothing to measure and clears a frame', () => {
    expect(bindReceiveMain(null, document.createElement('div'))()).toBeUndefined();
    expect(bindReceiveMain(document.createElement('div'), null)()).toBeUndefined();
    expect(clearReceiveMainFrame(null)).toBeUndefined();
    const main = document.createElement('div');
    main.style.width = '10px';
    main.style.marginLeft = '-20px';
    clearReceiveMainFrame(main);
    expect(main.style.width).toBe('');
    expect(main.style.marginLeft).toBe('');
  });

  it('applies the phone frame once when ResizeObserver is missing and cancels leftover overflow', () => {
    const previous = global.ResizeObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    const restore = setReceivePhone(true);
    const { scroll, main } = framedReceive({ left: '20px', right: '20px' });
    placeReceive(scroll, 0, 0, 390, 844);
    placeReceive(main.parentElement as HTMLElement, 20, 0, 350, 844);
    placeReceive(main, 20, 0, 350, 100);
    main.style.width = '999px';
    main.style.marginLeft = '-40px';
    Object.defineProperty(scroll, 'scrollHeight', { configurable: true, value: 900 });
    Object.defineProperty(scroll, 'clientHeight', { configurable: true, value: 844 });
    try {
      withReceiveMetrics('-20px', () => {
        const stop = bindReceiveMain(scroll, main);
        expect(main.style.width).toBe('390px');
        expect(main.style.marginLeft).toBe('-20px');
        expect(main.style.marginRight).toBe('-20px');
        expect(main.style.height).toBe('844px');
        expect(main.style.marginBottom).toBe('-56px');
        stop();
      });
    } finally {
      restore();
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });

  it('drops a stale bleed on a desk page and follows a later scrollport change', () => {
    const previous = global.ResizeObserver;
    const seen: Array<{ emit: ResizeObserverCallback; disconnected: boolean; target: Element | null }> = [];
    class RecordingResizeObserver {
      disconnected = false;
      target: Element | null = null;
      constructor(readonly emit: ResizeObserverCallback) {
        seen.push(this);
      }
      observe(target: Element): void {
        this.target = target;
      }
      disconnect(): void {
        this.disconnected = true;
      }
    }
    global.ResizeObserver = RecordingResizeObserver as unknown as typeof ResizeObserver;
    const restore = setReceivePhone(false);
    const { scroll, main } = framedReceive({ left: '20px', right: '20px' });
    placeReceive(scroll, 0, 0, 1280, 720);
    placeReceive(main.parentElement as HTMLElement, 360, 20, 560, 680);
    placeReceive(main, 360, 24, 560, 100);
    main.style.width = '390px';
    main.style.marginLeft = '-20px';
    Object.defineProperty(scroll, 'scrollHeight', { configurable: true, value: 720 });
    Object.defineProperty(scroll, 'clientHeight', { configurable: true, value: 720 });
    try {
      withReceiveMetrics('4px', () => {
        const stop = bindReceiveMain(scroll, main);
        expect(main.style.width).toBe('');
        expect(main.style.marginLeft).toBe('');
        expect(main.style.marginTop).toBe('4px');
        expect(main.style.height).toBe('696px');
        expect(main.style.marginBottom).toBe('0px');
        expect(seen).toHaveLength(1);
        expect(seen[0].target).toBe(scroll);
        placeReceive(scroll, 0, 0, 1280, 700);
        seen[0].emit([], seen[0] as unknown as ResizeObserver);
        expect(main.style.height).toBe('676px');
        stop();
        expect(seen[0].disconnected).toBe(true);
      });
    } finally {
      restore();
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });
});

function setStageHeights(element: HTMLElement, client: () => number, scroll: () => number): void {
  Object.defineProperty(element, 'clientHeight', { configurable: true, get: client });
  Object.defineProperty(element, 'scrollHeight', { configurable: true, get: scroll });
}

describe('send stage scrollport frame', () => {
  it('fills a phone stage from below the page bar to the scrollport bottom', () => {
    const restore = setReceivePhone(true);
    try {
      const scroll = document.createElement('div');
      const stage = document.createElement('div');
      placeReceive(scroll, 0, 0, 390, 844);
      placeReceive(stage, 20, 52, 350, 400);
      setStageHeights(
        scroll,
        () => 844,
        () => 844,
      );
      expect(sendStageMinHeight(scroll, stage)).toBe('792px');
    } finally {
      restore();
    }
  });

  it('fills a phone sent stage that starts at the scrollport top', () => {
    const restore = setReceivePhone(true);
    try {
      const scroll = document.createElement('div');
      const stage = document.createElement('div');
      placeReceive(scroll, 0, 0, 390, 844);
      placeReceive(stage, 20, 0, 350, 400);
      setStageHeights(
        scroll,
        () => 844,
        () => 844,
      );
      expect(sendStageMinHeight(scroll, stage)).toBe('844px');
    } finally {
      restore();
    }
  });

  it('measures a short desk scrollport and leaves a 720px form unset', () => {
    const restore = setReceivePhone(false);
    try {
      const scroll = document.createElement('div');
      const stage = document.createElement('div');
      placeReceive(scroll, 0, 0, 844, 390);
      placeReceive(stage, 0, 52, 520, 200);
      setStageHeights(
        scroll,
        () => 390,
        () => 390,
      );
      expect(sendStageMinHeight(scroll, stage)).toBe('338px');
      setStageHeights(
        scroll,
        () => 719,
        () => 719,
      );
      expect(sendStageMinHeight(scroll, stage)).toBe('667px');
      setStageHeights(
        scroll,
        () => 720,
        () => 720,
      );
      placeReceive(scroll, 0, 0, 1280, 720);
      placeReceive(stage, 360, 76, 520, 400);
      expect(sendStageMinHeight(scroll, stage)).toBe('');
      stage.dataset.testid = 'passkey-send-done';
      expect(sendStageMinHeight(scroll, stage)).toBe('644px');
    } finally {
      restore();
    }
  });

  it('uses no height when the stage is already below the scrollport', () => {
    const restore = setReceivePhone(true);
    try {
      const scroll = document.createElement('div');
      const stage = document.createElement('div');
      placeReceive(scroll, 0, 0, 390, 320);
      placeReceive(stage, 0, 900, 350, 40);
      setStageHeights(
        scroll,
        () => 320,
        () => 320,
      );
      expect(sendStageMinHeight(scroll, stage)).toBe('0px');
    } finally {
      restore();
    }
  });

  it('returns a disconnected cleanup when there is nothing to measure and clears a frame', () => {
    expect(bindSendStageFrame(null, document.createElement('div'))()).toBeUndefined();
    expect(bindSendStageFrame(document.createElement('div'), null)()).toBeUndefined();
    expect(clearSendStageFrame(null)).toBeUndefined();
    const stage = document.createElement('div');
    stage.style.minHeight = '792px';
    stage.style.maxHeight = '792px';
    stage.style.marginBottom = '-40px';
    stage.style.overflowY = 'auto';
    clearSendStageFrame(stage);
    expect(stage.style.minHeight).toBe('');
    expect(stage.style.maxHeight).toBe('');
    expect(stage.style.marginBottom).toBe('');
    expect(stage.style.overflowY).toBe('');
  });

  it('cancels trailing overflow on a phone stage that already fits', () => {
    const previous = global.ResizeObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    const restore = setReceivePhone(true);
    const scroll = document.createElement('div');
    const stage = document.createElement('div');
    placeReceive(scroll, 0, 0, 390, 844);
    placeReceive(stage, 20, 52, 350, 400);
    setStageHeights(
      scroll,
      () => 844,
      () => 900,
    );
    setStageHeights(
      stage,
      () => 792,
      () => 400,
    );
    stage.dataset.sendDesk = '';
    try {
      const stop = bindSendStageFrame(scroll, stage);
      expect(stage.dataset.sendDesk).toBeUndefined();
      expect(stage.style.minHeight).toBe('792px');
      expect(stage.style.maxHeight).toBe('');
      expect(stage.style.overflowY).toBe('');
      expect(stage.style.marginBottom).toBe('-56px');
      stop();
      expect(stage.style.minHeight).toBe('792px');
    } finally {
      restore();
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });

  it('clips a taller phone stage inside the host and cancels only the trailing overflow', () => {
    const previous = global.ResizeObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    const restore = setReceivePhone(true);
    const scroll = document.createElement('div');
    const stage = document.createElement('div');
    const chrome = 36;
    const client = 480;
    placeReceive(scroll, 0, 0, 390, client);
    placeReceive(stage, 0, 52, 350, 200);
    setStageHeights(
      stage,
      () => 200,
      () => 700,
    );
    setStageHeights(
      scroll,
      () => client,
      () => client + chrome + (stage.style.maxHeight === '' ? 272 : 0),
    );
    try {
      bindSendStageFrame(scroll, stage);
      expect(stage.style.minHeight).toBe('428px');
      expect(stage.style.maxHeight).toBe('428px');
      expect(stage.style.overflowY).toBe('hidden');
      expect(stage.style.marginBottom).toBe('-36px');
    } finally {
      restore();
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });

  it('drops a stale phone frame on a desk page', () => {
    const previous = global.ResizeObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    const restore = setReceivePhone(false);
    const scroll = document.createElement('div');
    const stage = document.createElement('div');
    stage.style.minHeight = '792px';
    stage.style.maxHeight = '792px';
    stage.style.marginBottom = '-56px';
    stage.style.overflowY = 'auto';
    placeReceive(scroll, 0, 0, 1280, 720);
    placeReceive(stage, 360, 76, 520, 400);
    setStageHeights(
      scroll,
      () => 720,
      () => 720,
    );
    try {
      bindSendStageFrame(scroll, stage);
      expect(stage.dataset.sendDesk).toBe('');
      expect(stage.style.minHeight).toBe('');
      expect(stage.style.maxHeight).toBe('');
      expect(stage.style.marginBottom).toBe('');
      expect(stage.style.overflowY).toBe('');
    } finally {
      restore();
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });

  it('clips a short wide form inside the host and withholds desktop spacers', () => {
    const previous = global.ResizeObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    const restore = setReceivePhone(false);
    const scroll = document.createElement('div');
    const stage = document.createElement('div');
    const chrome = 36;
    const client = 390;
    placeReceive(scroll, 0, 0, 844, client);
    placeReceive(stage, 0, 52, 520, 200);
    setStageHeights(
      stage,
      () => 200,
      () => 700,
    );
    setStageHeights(
      scroll,
      () => client,
      () => client + chrome + (stage.style.maxHeight === '' ? 200 : 0),
    );
    try {
      bindSendStageFrame(scroll, stage);
      expect(stage.dataset.sendDesk).toBeUndefined();
      expect(stage.style.minHeight).toBe('338px');
      expect(stage.style.maxHeight).toBe('338px');
      expect(stage.style.overflowY).toBe('hidden');
      expect(stage.style.marginBottom).toBe('-36px');
    } finally {
      restore();
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });

  it('measures done from the scrollport on a tall desk and again inside a 700px host', () => {
    const previous = global.ResizeObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    const restore = setReceivePhone(false);
    const scroll = document.createElement('div');
    const stage = document.createElement('div');
    stage.dataset.testid = 'passkey-send-done';
    let client = 720;
    let overflow = 72;
    scroll.getBoundingClientRect = () => receiveBox(0, 0, 1280, client);
    stage.getBoundingClientRect = () => receiveBox(380, 24, 520, 400);
    setStageHeights(
      scroll,
      () => client,
      () => client + overflow,
    );
    setStageHeights(
      stage,
      () => 400,
      () => 400,
    );
    try {
      bindSendStageFrame(scroll, stage);
      expect(stage.dataset.sendDesk).toBe('');
      expect(stage.style.minHeight).toBe('696px');
      expect(stage.style.maxHeight).toBe('');
      expect(stage.style.overflowY).toBe('');
      expect(stage.style.marginBottom).toBe('-72px');
      client = 700;
      overflow = 60;
      bindSendStageFrame(scroll, stage);
      expect(stage.dataset.sendDesk).toBeUndefined();
      expect(stage.style.minHeight).toBe('676px');
      expect(stage.style.marginBottom).toBe('-60px');
      expect(stage.style.maxHeight).toBe('');
    } finally {
      restore();
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });

  it('follows a shorter host and then a desk viewport', () => {
    const previous = global.ResizeObserver;
    const seen: Array<{ emit: ResizeObserverCallback; disconnected: boolean; target: Element | null }> = [];
    class RecordingResizeObserver {
      disconnected = false;
      target: Element | null = null;
      constructor(readonly emit: ResizeObserverCallback) {
        seen.push(this);
      }
      observe(target: Element): void {
        this.target = target;
      }
      disconnect(): void {
        this.disconnected = true;
      }
    }
    global.ResizeObserver = RecordingResizeObserver as unknown as typeof ResizeObserver;
    const restore = setReceivePhone(true);
    let restoreDesk: (() => void) | undefined;
    const scroll = document.createElement('div');
    const stage = document.createElement('div');
    let client = 844;
    scroll.getBoundingClientRect = () => receiveBox(0, 0, 390, client);
    stage.getBoundingClientRect = () => receiveBox(20, 52, 350, 100);
    setStageHeights(
      scroll,
      () => client,
      () => client,
    );
    setStageHeights(
      stage,
      () => 100,
      () => 100,
    );
    try {
      const stop = bindSendStageFrame(scroll, stage);
      expect(stage.style.minHeight).toBe('792px');
      expect(stage.dataset.sendDesk).toBeUndefined();
      expect(seen).toHaveLength(1);
      expect(seen[0].target).toBe(scroll);
      client = 480;
      seen[0].emit([], seen[0] as unknown as ResizeObserver);
      expect(stage.style.minHeight).toBe('428px');
      expect(stage.style.maxHeight).toBe('');
      restore();
      restoreDesk = setReceivePhone(false);
      seen[0].emit([], seen[0] as unknown as ResizeObserver);
      expect(stage.dataset.sendDesk).toBeUndefined();
      expect(stage.style.minHeight).toBe('428px');
      client = 720;
      seen[0].emit([], seen[0] as unknown as ResizeObserver);
      expect(stage.dataset.sendDesk).toBe('');
      expect(stage.style.minHeight).toBe('');
      expect(stage.style.marginBottom).toBe('');
      client = 390;
      seen[0].emit([], seen[0] as unknown as ResizeObserver);
      expect(stage.dataset.sendDesk).toBeUndefined();
      expect(stage.style.minHeight).toBe('338px');
      stop();
      expect(seen[0].disconnected).toBe(true);
    } finally {
      restoreDesk?.();
      restore();
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });

  it('clips to the unzoomed visual bottom and restores the scrollport when it closes', () => {
    const previousObserver = global.ResizeObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    const previousViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');
    const previousInner = Object.getOwnPropertyDescriptor(window, 'innerHeight');
    const listeners: { type: string; listener: EventListener }[] = [];
    const visual = {
      height: 900,
      offsetTop: 0,
      scale: 1,
      addEventListener(type: string, listener: EventListener): void {
        listeners.push({ type, listener });
      },
      removeEventListener(type: string, listener: EventListener): void {
        const index = listeners.findIndex((entry) => entry.type === type && entry.listener === listener);
        if (index >= 0) listeners.splice(index, 1);
      },
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: visual });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 960 });
    const restore = setReceivePhone(true);
    const scroll = document.createElement('div');
    const stage = document.createElement('div');
    placeReceive(scroll, 0, 40, 390, 700);
    placeReceive(stage, 20, 92, 350, 100);
    setStageHeights(
      scroll,
      () => 700,
      () => 756,
    );
    setStageHeights(
      stage,
      () => 100,
      () => 100,
    );
    const emit = (type: string): void => {
      const entry = listeners.find((item) => item.type === type);
      if (!entry) throw new Error(`missing ${type} listener`);
      entry.listener(new Event(type));
    };
    try {
      const stop = bindSendStageFrame(scroll, stage);
      expect(window.innerHeight).toBe(960);
      expect(listeners.map((entry) => entry.type).sort()).toEqual(['resize', 'scroll']);
      expect(sendStageMinHeight(scroll, stage)).toBe('648px');
      expect(stage.style.minHeight).toBe('648px');
      expect(stage.style.marginBottom).toBe('-56px');
      expect(stage.style.maxHeight).toBe('');
      visual.height = 360;
      visual.offsetTop = 70;
      visual.scale = 2;
      emit('resize');
      expect(stage.style.minHeight).toBe('648px');
      expect(stage.style.marginBottom).toBe('-56px');
      visual.scale = 1;
      emit('resize');
      expect(sendStageMinHeight(scroll, stage)).toBe('338px');
      expect(stage.style.minHeight).toBe('338px');
      expect(stage.style.minHeight).not.toBe(`${window.innerHeight - 92}px`);
      expect(stage.style.minHeight).not.toBe('268px');
      expect(stage.style.marginBottom).toBe('0px');
      expect(stage.style.overflowY).toBe('');
      visual.offsetTop = 110;
      emit('scroll');
      expect(stage.style.minHeight).toBe('378px');
      expect(stage.style.marginBottom).toBe('0px');
      visual.height = 900;
      visual.offsetTop = 0;
      emit('resize');
      expect(sendStageMinHeight(scroll, stage)).toBe('648px');
      expect(stage.style.minHeight).toBe('648px');
      expect(stage.style.marginBottom).toBe('-56px');
      stop();
      expect(listeners).toEqual([]);
      visual.height = 360;
      visual.offsetTop = 70;
      expect(stage.style.minHeight).toBe('648px');
      expect(stage.style.marginBottom).toBe('-56px');
    } finally {
      restore();
      if (previousViewport) Object.defineProperty(window, 'visualViewport', previousViewport);
      else Reflect.deleteProperty(window, 'visualViewport');
      if (previousInner) Object.defineProperty(window, 'innerHeight', previousInner);
      else Reflect.deleteProperty(window, 'innerHeight');
      global.ResizeObserver = previousObserver as typeof ResizeObserver;
    }
  });

  it('measures the mounted amount stage from the layout scrollport', async () => {
    const previousRect = HTMLElement.prototype.getBoundingClientRect;
    const previousObserver = global.ResizeObserver;
    const restore = setReceivePhone(true);
    class RecordingResizeObserver {
      observe(): void {
        return undefined;
      }
      disconnect(): void {
        return undefined;
      }
    }
    global.ResizeObserver = RecordingResizeObserver as unknown as typeof ResizeObserver;
    const scroll = document.createElement('div');
    document.body.appendChild(scroll);
    setStageHeights(
      scroll,
      () => 844,
      () => 900,
    );
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.dataset.testid === 'passkey-send-amount') return receiveBox(20, 52, 350, 400);
      return receiveBox(0, 0, 390, 844);
    };
    let unmount: (() => void) | undefined;
    try {
      ({ unmount } = render(
        <PasskeySendPanel
          scrollRef={{ current: scroll }}
          loadFees={async () => FEES}
          send={jest.fn()}
          onDone={jest.fn()}
          network="regtest"
        />,
      ));
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      const dialog = screen.getByRole('dialog', { name: 'Enter address' });
      fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), {
        target: { value: ADDR },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
      const stage = screen.getByTestId('passkey-send-amount');
      const amount = screen.getByLabelText('Amount (sats)');
      expect(amount).toHaveFocus();
      expect(stage.className).toContain('group');
      expect(stage.className).not.toContain('100dvh');
      expect(stage).not.toHaveAttribute('data-send-desk');
      expect(stage.style.minHeight).toBe('792px');
      expect(stage.style.maxHeight).toBe('');
      expect(screen.getByRole('button', { name: 'Continue' }).className).toContain('border-[transparent]');
      expect(within(stage).queryByRole('heading')).not.toBeInTheDocument();
    } finally {
      unmount?.();
      scroll.remove();
      restore();
      HTMLElement.prototype.getBoundingClientRect = previousRect;
      global.ResizeObserver = previousObserver as typeof ResizeObserver;
    }
  });
});

describe('send amount fitting', () => {
  function setFieldWidths(input: HTMLInputElement, clientWidth: number, scrollWidth: (size: number) => number): void {
    Object.defineProperty(input, 'clientWidth', { configurable: true, get: () => clientWidth });
    Object.defineProperty(input, 'scrollWidth', {
      configurable: true,
      get() {
        return scrollWidth(Number.parseFloat((this as HTMLInputElement).style.fontSize));
      },
    });
  }

  async function amountField(value: string): Promise<HTMLInputElement> {
    await renderSend(jest.fn());
    enterAmount(ADDR, value);
    return screen.getByLabelText('Amount (sats)') as HTMLInputElement;
  }

  it('steps a wide figure down to the first size that fits and never below 16px', async () => {
    const input = await amountField('1');
    setFieldWidths(input, 300, (size) => size * 10);
    fireEvent.change(input, { target: { value: '9'.repeat(21) } });
    expect(input.style.fontSize).toBe('30px');

    setFieldWidths(input, 300, () => 10000);
    fireEvent.change(input, { target: { value: '8'.repeat(21) } });
    expect(input.style.fontSize).toBe('16px');
  });

  it('keeps a short figure at 48px', async () => {
    const input = await amountField('');
    setFieldWidths(input, 400, () => 20);
    fireEvent.change(input, { target: { value: '12' } });
    expect(input.style.fontSize).toBe('48px');
  });

  it('refits when the amount field gets narrower and ignores a height-only notice', async () => {
    const previous = global.ResizeObserver;
    const seen: Array<{ emit: ResizeObserverCallback; disconnected: boolean; target: Element | null }> = [];
    class RecordingResizeObserver {
      disconnected = false;
      target: Element | null = null;
      constructor(readonly emit: ResizeObserverCallback) {
        seen.push(this);
      }
      observe(target: Element): void {
        this.target = target;
      }
      disconnect(): void {
        this.disconnected = true;
      }
    }
    global.ResizeObserver = RecordingResizeObserver as unknown as typeof ResizeObserver;
    try {
      const input = await amountField('1');
      setFieldWidths(input, 400, (size) => size * 10);
      fireEvent.change(input, { target: { value: '9'.repeat(21) } });
      expect(input.style.fontSize).toBe('40px');
      const current = seen[seen.length - 1];
      expect(current.target).toBe(input);
      expect(seen[0].disconnected).toBe(true);

      setFieldWidths(input, 400, () => 10000);
      current.emit([], current as unknown as ResizeObserver);
      expect(input.style.fontSize).toBe('40px');

      setFieldWidths(input, 200, () => 10000);
      current.emit([], current as unknown as ResizeObserver);
      expect(input.style.fontSize).toBe('16px');
    } finally {
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });

  it('fits the amount once when ResizeObserver is missing', async () => {
    const previous = global.ResizeObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    try {
      const input = await amountField('');
      setFieldWidths(input, 300, (size) => size * 10);
      fireEvent.change(input, { target: { value: '9'.repeat(21) } });
      expect(input.style.fontSize).toBe('30px');
      setFieldWidths(input, 120, () => 10000);
      expect(input.style.fontSize).toBe('30px');
    } finally {
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });

  it('ignores a missing scan target and an unfinished send', () => {
    const getUserMedia = jest.fn();
    expect(cameraSupport({ getUserMedia } as unknown as MediaDevices, true)).toBeUndefined();
    expect(cameraSupport({ getUserMedia } as unknown as MediaDevices, false)).toBeUndefined();
    expect(cameraSupport(undefined, false)).toBe('insecure');
    expect(cameraSupport({} as MediaDevices, false)).toBe('insecure');
    expect(cameraSupport(undefined, true)).toBe('unavailable');
    expect(cameraSupport(undefined, undefined)).toBe('unavailable');
    expect(cameraSupport({} as MediaDevices, true)).toBe('unavailable');
    expect(cameraErrorState(Object.assign(new Error('x'), { name: 'NotFoundError' }))).toBe('no-camera');
    expect(cameraErrorState({ name: 'OverconstrainedError' })).toBe('no-camera');
    expect(cameraErrorState({ name: 'NotAllowedError' })).toBe('denied');
    expect(cameraErrorState({ name: 'NotReadableError' })).toBe('denied');
    expect(cameraErrorState(new Error('denied'))).toBe('denied');
    expect(cameraErrorState(null)).toBe('denied');
    expect(cameraErrorState(undefined)).toBe('denied');
    expect(scanFrameStale(false, false)).toBe(true);
    expect(scanFrameStale(false, true)).toBe(true);
    expect(scanFrameStale(true, true)).toBe(true);
    expect(scanFrameStale(true, false)).toBe(false);
    const select = jest.fn();
    acceptEnteredAddress(undefined, select);
    expect(select).not.toHaveBeenCalled();
    acceptEnteredAddress(ADDR, select);
    expect(select).toHaveBeenCalledWith(ADDR);
    expect(readySendDone('camera', undefined, undefined)).toBeUndefined();
    expect(readySendDone('done', undefined, REVIEW)).toBeUndefined();
    expect(readySendDone('done', { txid: 'x' }, undefined)).toBeUndefined();
    expect(readySendDone('done', { txid: 'abc' }, REVIEW)).toEqual({
      result: { txid: 'abc' },
      review: REVIEW,
    });
  });
});

describe('PasskeySendPanel', () => {
  it('opens four scan tiles and continues only from a valid address of the network', async () => {
    await renderSend(jest.fn());
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Paste',
      'Enter',
      'Contacts',
      'To bank',
    ]);
    const contacts = screen.getByRole('button', { name: 'Contacts' });
    expect(contacts).toBeDisabled();
    expect(contacts).toHaveClass('bg-white', 'border-dfxGray-500', 'text-dfxBlue-800');
    const stage = screen.getByTestId('passkey-send-camera').firstElementChild as HTMLElement;
    expect(stage).toHaveClass('overflow-hidden', '[container-type:size]');
    expect(stage).not.toHaveClass('overflow-y-auto');
    expect(screen.getByRole('status')).toHaveTextContent('QR scanning is not available in this browser.');
    expect(screen.queryByRole('button', { name: 'Allow camera' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'To bank' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    const dialog = screen.getByRole('dialog', { name: 'Enter address' });
    expect(within(dialog).getByText('Starts with bcrt1.')).toBeInTheDocument();
    const continueButton = within(dialog).getByRole('button', { name: 'Continue' });
    expect(continueButton).toBeDisabled();
    const field = within(dialog).getByLabelText('Bitcoin address');
    fireEvent.change(field, { target: { value: '   ' } });
    expect(continueButton).toBeDisabled();
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(continueButton);
    expect(dialog).toBeInTheDocument();
    // An address is checked as it is typed: an invalid one says so at the field and keeps Continue off.
    // The reason is a polite live region (read once the typing settles), not an alert per key.
    const reason = within(dialog).getByTestId('passkey-send-address-error');
    expect(reason).toHaveAttribute('aria-live', 'polite');
    expect(reason).toBeEmptyDOMElement();
    fireEvent.change(field, { target: { value: 'not-an-address' } });
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    expect(reason).toHaveTextContent('This is not a valid Bitcoin address.');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAttribute('aria-describedby', 'passkey-send-address-error passkey-send-address-hint');
    expect(continueButton).toBeDisabled();
    fireEvent.click(continueButton);
    expect(dialog).toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq9e75rs' } });
    expect(reason).toHaveTextContent('This address belongs to another Bitcoin network.');
    expect(continueButton).toBeDisabled();
    fireEvent.change(field, { target: { value: ADDR } });
    expect(reason).toBeEmptyDOMElement();
    expect(field).not.toHaveAttribute('aria-invalid');
    expect(field).toHaveAttribute('aria-describedby', 'passkey-send-address-hint');
    expect(continueButton).toBeEnabled();
    fireEvent.click(continueButton);

    const amount = screen.getByLabelText('Amount (sats)');
    expect(amount).toHaveFocus();
    expect(amount.parentElement).toHaveClass('passkey-amount-field');
    expect(amount.style.fontSize).toBe('');
    expect(amount.nextElementSibling).toHaveTextContent('sats');
    expect(screen.getByText(SHORT_ADDR)).toBeInTheDocument();
    expect(screen.queryByText(/CHF/)).not.toBeInTheDocument();
    expect(amount).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('returns focus to Enter after the address sheet closes', async () => {
    await renderSend(jest.fn());
    const enter = screen.getByRole('button', { name: 'Enter' });
    fireEvent.click(enter);
    const dialog = screen.getByRole('dialog', { name: 'Enter address' });
    const field = within(dialog).getByLabelText('Bitcoin address');
    field.focus();
    expect(field).toHaveFocus();
    expect(dialog.closest('.passkey-camera-sheet')).not.toBeNull();
    expect(dialog.closest('.passkey-camera-sheet')?.className ?? '').not.toContain('440px');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(enter).toHaveFocus();
  });

  it('keeps Continue disabled for a fraction and leaves an amount above dust to wallet-api', async () => {
    const send = jest.fn(async () => {
      throw Object.assign(new Error('AmountInvalid'), {
        statusCode: 400,
        code: 'AmountInvalid',
        userMessage: 'This amount is not valid.',
        retryable: false,
      });
    });
    await renderSend(send);
    enterAmount(ADDR, '1.5');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '294' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Amount (sats)')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const alert = await screen.findByTestId('passkey-send-review-error');
    expect(alert).toHaveTextContent('This amount is not valid.');
    expect(alert).not.toHaveTextContent('AmountInvalid');
    expect(send).toHaveBeenCalledWith({ ...INPUT, amount: '294' }, expect.any(Function));
  });

  it.each([
    ['0', 294],
    ['293', 294],
  ])('refuses %s sats below the dust limit of the P2WPKH recipient at the amount field', async (typed, minimum) => {
    const send = jest.fn();
    await renderSend(send);
    enterAmount(ADDR, typed);
    const message = screen.getByTestId('passkey-send-dust');
    expect(message).toHaveTextContent(`This amount is too small to send. The minimum is ${minimum} sats.`);
    expect(message).toHaveAttribute('aria-live', 'polite');
    // The amount field is described by the message and marked invalid.
    const field = screen.getByLabelText('Amount (sats)');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAttribute('aria-describedby', message.id);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(send).not.toHaveBeenCalled();
    // Send everything is never dust: wallet-api decides what is left after the fee.
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    expect(screen.queryByTestId('passkey-send-dust')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('describes a dust amount by the dust message and the missing fee estimates together', async () => {
    await renderSend(jest.fn(), () => Promise.reject(new Error('503')));
    enterAmount(ADDR, '100');
    const field = screen.getByLabelText('Amount (sats)');
    const notes = (field.getAttribute('aria-describedby') ?? '').split(' ');
    expect(notes).toHaveLength(2);
    expect(document.getElementById(notes[0])).toHaveTextContent('The minimum is 294 sats.');
    expect(document.getElementById(notes[1])).toHaveTextContent('Fee estimates are not available.');
    fireEvent.change(field, { target: { value: '1000' } });
    expect(document.getElementById(field.getAttribute('aria-describedby') ?? '')).toHaveTextContent(
      'Fee estimates are not available.',
    );
    expect(field).not.toHaveAttribute('aria-invalid');
  });

  it('fits the amount figure to the measured field and clears it when the field has no room', async () => {
    await renderSend(jest.fn());
    enterAmount(ADDR, '');
    const amount = screen.getByLabelText('Amount (sats)');
    expect(amount.style.fontSize).toBe('');
    Object.defineProperty(amount, 'clientWidth', { configurable: true, value: 400 });
    const original = window.getComputedStyle;
    window.getComputedStyle = ((element: Element) => {
      const style = original(element);
      if (element !== amount) return style;
      return new Proxy(style, {
        get(target, prop, receiver) {
          if (prop === 'paddingLeft') return '12px';
          if (prop === 'paddingRight') return '52px';
          if (prop === 'borderLeftWidth' || prop === 'borderRightWidth') return '1px';
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
        },
      });
    }) as typeof window.getComputedStyle;
    try {
      fireEvent.change(amount, { target: { value: '1' } });
      expect(amount.style.fontSize).toBe('48px');
      Object.defineProperty(amount, 'scrollWidth', {
        configurable: true,
        get() {
          return Number.parseFloat((this as HTMLInputElement).style.fontSize) * 10;
        },
      });
      fireEvent.change(amount, { target: { value: '1'.repeat(21) } });
      expect(amount.style.fontSize).toBe('40px');
      Object.defineProperty(amount, 'clientWidth', { configurable: true, value: 66 });
      fireEvent.change(amount, { target: { value: '12' } });
      expect(amount.style.fontSize).toBe('');
    } finally {
      window.getComputedStyle = original;
    }
  });

  it('shows the passed balance, toggles send-everything, and stays on Continue while preparing', async () => {
    const pending = deferred<void>();
    const send: SendPayment = async (input, confirm) => {
      expect(input).toEqual({ destination: ADDR, amount: 'max', feeRate: 'normal' });
      await pending.promise;
      await confirm(REVIEW);
      return new Promise<{ txid: string }>(() => undefined);
    };
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        availableSats=""
      />,
    );
    enterAmount(ADDR, '15000');
    expect(screen.queryByText(/Available/)).not.toBeInTheDocument();
    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        availableSats="210000"
      />,
    );
    expect(screen.getByText('Available 210000 sats')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    expect(screen.getByText('The network fee is taken from the amount.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('15000');
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const preparing = screen.getByRole('button', { name: 'Continue' });
    expect(preparing).toBeDisabled();
    expect(preparing).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Send everything' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Preparing the payment…' })).not.toBeInTheDocument();
    await act(async () => pending.resolve());
    expect(screen.getByTestId('passkey-send-review')).toBeInTheDocument();
  });

  it('draws the send-everything note across the full amount box', async () => {
    await renderSend(jest.fn());
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    const note = screen.getByText('The network fee is taken from the amount.');
    expect(note).toHaveClass('w-full');
    const box = note.closest('.passkey-amount-field');
    expect(box).not.toBe(note);
    expect(box).toHaveClass('w-full', 'rounded-[16px]', 'border-dfxGray-500', 'bg-white');
    expect(screen.getByRole('button', { name: 'Send everything' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    expect(screen.getByRole('button', { name: 'Send everything' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps To bank in view, names the network, and pastes non-empty text as the recipient', async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const onSell = jest.fn();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: jest.fn().mockResolvedValue('   ') },
    });
    try {
      const hints: Array<[string, string]> = [
        ['mainnet', 'Starts with bc1, 1 or 3.'],
        ['testnet4', 'Starts with tb1, m, n or 2.'],
        ['regtest', 'Starts with bcrt1.'],
      ];
      for (const [network, hint] of hints) {
        const view = render(
          <PasskeySendPanel
            loadFees={async () => FEES}
            send={jest.fn()}
            onDone={jest.fn()}
            network={network as 'mainnet' | 'testnet4' | 'regtest'}
          />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
        expect(screen.getByText(hint)).toBeInTheDocument();
        view.unmount();
      }

      const plain = render(<PasskeySendPanel loadFees={async () => FEES} send={jest.fn()} onDone={jest.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      expect(screen.getByLabelText('Bitcoin address')).toHaveAttribute('aria-describedby', 'passkey-send-address-hint');
      expect(document.getElementById('passkey-send-address-hint')).toHaveTextContent('');
      const sheetContinue = within(screen.getByRole('dialog', { name: 'Enter address' })).getByRole('button', {
        name: 'Continue',
      });
      fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: 'not-an-address' } });
      expect(sheetContinue).toBeDisabled();
      // Without a network the wallet is mainnet's: a mainnet address is accepted.
      fireEvent.change(screen.getByLabelText('Bitcoin address'), {
        target: { value: 'bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq9e75rs' },
      });
      expect(sheetContinue).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      expect(await screen.findByTestId('passkey-send-paste-invalid')).toHaveTextContent('No Bitcoin address to paste');
      plain.unmount();

      const view = render(
        <PasskeySendPanel
          loadFees={async () => FEES}
          send={jest.fn()}
          onDone={jest.fn()}
          network="regtest"
          onSell={onSell}
          dfxUnreachable
          sellBusy
        />,
      );
      const bank = screen.getByRole('button', { name: 'Opening…' });
      expect(bank).toBeDisabled();
      expect(bank).toHaveAttribute('aria-busy', 'true');
      expect(bank.querySelector('path')).toHaveAttribute('d', 'M3 10l9-6 9 6M5 10v8M19 10v8M9 10v8M15 10v8M3 20h18');
      const notice = screen.getByTestId('passkey-send-dfx');
      expect(notice).toHaveTextContent('DFX could not be reached');
      expect(notice).toHaveTextContent('Your wallet is fine. Try again in a moment.');
      const tiles = bank.parentElement as HTMLElement;
      expect(tiles).toHaveClass('grid-cols-4', 'passkey-send-tiles');
      expect(notice.compareDocumentPosition(tiles) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(screen.getByRole('button', { name: 'Paste' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Enter' })).toBeDisabled();
      view.unmount();

      const besideBank = render(
        <PasskeySendPanel
          loadFees={async () => FEES}
          send={jest.fn()}
          onDone={jest.fn()}
          network="regtest"
          onSell={onSell}
        />,
      );
      expect(screen.getByRole('button', { name: 'To bank' })).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      expect(await screen.findByTestId('passkey-send-paste-invalid')).toHaveTextContent(
        'Copy a Bitcoin address first, or enter it by hand.',
      );
      expect(screen.getByRole('button', { name: 'To bank' })).toBeVisible();
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      besideBank.unmount();

      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: jest.fn().mockResolvedValue(`  bitcoin:${ADDR}?amount=1  `) },
      });
      const pasted = render(
        <PasskeySendPanel
          loadFees={async () => FEES}
          send={jest.fn()}
          onDone={jest.fn()}
          network="regtest"
          onSell={onSell}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'To bank' }));
      expect(onSell).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      // A pasted BIP21 URI keeps only its bare address; its amount (1 BTC) fills the amount field.
      expect(await screen.findByText(SHORT_ADDR)).toBeInTheDocument();
      expect(screen.queryByText(/bitcoin:/)).not.toBeInTheDocument();
      expect(screen.getByLabelText('Amount (sats)')).toHaveValue('100000000');
      pasted.unmount();

      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: jest.fn().mockResolvedValue('not an address') },
      });
      const raw = render(
        <PasskeySendPanel loadFees={async () => FEES} send={jest.fn()} onDone={jest.fn()} network="regtest" />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      // Pasted text that is no address stays on the scanner with its reason; the amount step does not open.
      expect(await screen.findByTestId('passkey-send-recipient-invalid')).toHaveTextContent(
        'This is not a valid Bitcoin address.',
      );
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-send-paste-invalid')).not.toBeInTheDocument();
      // Enter clears the reason; a valid paste afterwards opens the amount step.
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      expect(screen.queryByTestId('passkey-send-recipient-invalid')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: jest.fn().mockResolvedValue(ADDR) },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      expect(await screen.findByText(SHORT_ADDR)).toBeInTheDocument();
      expect(screen.getByLabelText('Amount (sats)')).toHaveValue('');
      raw.unmount();

      const disabledSell = render(
        <PasskeySendPanel
          loadFees={async () => FEES}
          send={jest.fn()}
          onDone={jest.fn()}
          network="regtest"
          onSell={onSell}
          sellDisabled
        />,
      );
      expect(screen.getByRole('button', { name: 'To bank' })).toBeDisabled();
      disabledSell.unmount();
    } finally {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('disables Paste and Enter while To bank is opening', async () => {
    render(
      <PasskeySendPanel loadFees={async () => FEES} send={jest.fn()} onDone={jest.fn()} network="regtest" sellBusy />,
    );
    expect(await screen.findByRole('status')).toHaveTextContent('QR scanning is not available in this browser.');
    expect(screen.getByRole('button', { name: 'Paste' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enter' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Contacts' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Opening…' })).toBeDisabled();
  });

  it('ignores a clipboard read that resolves while To bank is opening', async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const read = deferred<string>();
    const readText = jest.fn(() => read.promise);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
    const props = {
      loadFees: async () => FEES,
      send: jest.fn(),
      onDone: jest.fn(),
      network: 'regtest' as const,
    };
    try {
      const view = render(<PasskeySendPanel {...props} />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      await waitFor(() => expect(readText).toHaveBeenCalledTimes(1));
      view.rerender(<PasskeySendPanel {...props} sellBusy />);
      await act(async () => {
        read.resolve(ADDR);
        await read.promise;
      });
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-send-paste-invalid')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-send-paste-unavailable')).not.toBeInTheDocument();
    } finally {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('ignores a scanned code while To bank is opening and takes the next one after', async () => {
    const previousDetector = Object.getOwnPropertyDescriptor(globalThis, 'BarcodeDetector');
    const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    const previousRaf = window.requestAnimationFrame;
    const previousCancel = window.cancelAnimationFrame;
    const ignored = 'bcrt1qzyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3lgth6c';
    const ignoredCode = `  ${ignored}  `;
    const taken = ADDR;
    const detect = jest
      .fn()
      .mockResolvedValueOnce([{ rawValue: ignoredCode }])
      .mockResolvedValueOnce([{ rawValue: taken }]);
    let nextFrame: FrameRequestCallback | undefined;
    class Detector {
      detect = detect;
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [{ stop: jest.fn() }] }) },
    });
    window.requestAnimationFrame = jest.fn((callback: FrameRequestCallback) => {
      nextFrame = callback;
      return 11;
    });
    window.cancelAnimationFrame = jest.fn();
    const props = {
      loadFees: async () => FEES,
      send: jest.fn(),
      onDone: jest.fn(),
      network: 'regtest' as const,
    };
    try {
      const view = render(<PasskeySendPanel {...props} sellBusy />);
      expect(screen.getByRole('button', { name: 'Paste' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Enter' })).toBeDisabled();
      await waitFor(() => expect(nextFrame).toBeDefined());
      expect(screen.getByTestId('passkey-send-scan')).toBeInTheDocument();
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      expect(screen.queryByText(shortMiddle(ignoredCode).trim())).not.toBeInTheDocument();

      view.rerender(<PasskeySendPanel {...props} sellBusy={false} />);
      expect(screen.getByRole('button', { name: 'Paste' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      await act(async () => nextFrame?.(0));
      expect(await screen.findByLabelText('Amount (sats)')).toBeInTheDocument();
      expect(screen.getByText(shortMiddle(taken))).toBeInTheDocument();
      expect(screen.queryByText(shortMiddle(ignoredCode).trim())).not.toBeInTheDocument();
    } finally {
      if (previousDetector) Object.defineProperty(globalThis, 'BarcodeDetector', previousDetector);
      else Reflect.deleteProperty(globalThis, 'BarcodeDetector');
      if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
      window.requestAnimationFrame = previousRaf;
      window.cancelAnimationFrame = previousCancel;
    }
  });

  it('shows an unavailable paste through the danger notice', async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {} });
    try {
      await renderSend(jest.fn());
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      const notice = screen.getByTestId('passkey-send-paste-unavailable');
      expect(notice).toHaveClass('passkey-danger-notice');
      expect(notice).toHaveAttribute('role', 'alert');
      expect(notice.querySelector('strong')).toHaveTextContent('Paste is not available in this browser.');
      expect(notice.querySelector('p')).toBeNull();
    } finally {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('reviews the verified summary, re-prepares on speed change and sends only after confirmation', async () => {
    const secondPrepare = deferred<void>();
    const finished = deferred<{ txid: string }>();
    const decisions: boolean[] = [];
    let staleConfirm: Parameters<SendPayment>[1] | undefined;
    const send = jest
      .fn<ReturnType<SendPayment>, Parameters<SendPayment>>()
      .mockImplementationOnce(async (_input, confirm) => {
        staleConfirm = confirm;
        decisions.push(await confirm(REVIEW));
        throw new Error('superseded');
      })
      .mockImplementationOnce(async (input, confirm) => {
        await secondPrepare.promise;
        decisions.push(await confirm({ ...REVIEW, feeRate: FEES.rates[input.feeRate] }));
        return finished.promise;
      });
    await renderSend(send);
    enterAmount(`  ${ADDR}  `, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    expect(screen.getByRole('heading', { level: 2, name: 'Check the payment' })).toHaveFocus();
    expect(send).toHaveBeenNthCalledWith(
      1,
      { destination: ADDR, amount: '15000', feeRate: 'normal' },
      expect.any(Function),
    );
    expect(screen.getByText('15000 sats')).toBeInTheDocument();
    expect(screen.getByText('141 sats')).toBeInTheDocument();
    // The review shows what wallet-api returns; it adds up no total of its own.
    expect(screen.queryByText('Total')).not.toBeInTheDocument();
    expect(screen.getByLabelText(ADDR).querySelector('.addr-long')).toHaveTextContent('bcrt 1qqq');
    expect(screen.getByLabelText(ADDR).querySelector('.addr-short')).toHaveTextContent(SHORT_ADDR);
    expect(screen.getAllByText('Network fee').length).toBeGreaterThan(1);
    expect(screen.queryByText(/CHF/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Normal/ }));
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Fast/ }));
    if (!staleConfirm) throw new Error('Missing first confirmation callback');
    await expect(staleConfirm(REVIEW)).resolves.toBe(false);
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeDisabled();
    expect(screen.getByRole('group', { name: 'Network fee' })).toBeDisabled();
    await act(async () => secondPrepare.resolve());
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenNthCalledWith(
      2,
      { destination: ADDR, amount: '15000', feeRate: 'fast' },
      expect.any(Function),
    );
    expect(decisions[0]).toBe(false);
    expect(screen.getByRole('button', { name: /Fast/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await waitFor(() => expect(decisions[1]).toBe(true));
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    await act(async () => finished.resolve({ txid: 'abc123' }));
    expect(screen.getByRole('status')).toHaveTextContent('Payment sent');
    expect(screen.getByRole('heading', { level: 2, name: 'Payment sent' })).toHaveFocus();
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('abc123');
    expect(screen.getByText('Waiting for confirmation')).toBeInTheDocument();
  });

  // A payment a hardware wallet signs can wait on the device for as long as the visitor likes: the review says so, and
  // Back ends the payment there instead of leaving it to run.
  it('shows the note of a payment a device signs, and hands Back to it while it submits', async () => {
    const finished = deferred<{ txid: string }>();
    const onBack = jest.fn();
    await renderSend(
      async (_input, confirm) => {
        await confirm(REVIEW);
        return finished.promise;
      },
      undefined,
      undefined,
      { signing: { note: <p>Confirm on the device</p>, onBack, onForm: jest.fn() } },
    );
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    expect(screen.queryByText('Confirm on the device')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    // The fees are read once more first.
    expect(await screen.findByText('Confirm on the device')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    // The payment decides what comes next: here it ends with its refusal.
    expect(screen.getByTestId('passkey-send-review')).toBeInTheDocument();
    await act(async () => finished.reject(coded('send-cancelled')));
    expect(screen.queryByText('Confirm on the device')).not.toBeInTheDocument();
  });

  it('takes the Back of the page to the payment a device signs, and back to the amount before it is confirmed', async () => {
    const onBack = jest.fn();
    const onForm = jest.fn();
    render(
      <PasskeyWalletPage title="Send" onBack={jest.fn()}>
        <PasskeySendPanel
          loadFees={async () => FEES}
          send={async (_input, confirm) => {
            if (!(await confirm(REVIEW))) throw coded('send-cancelled');
            return new Promise<SendResult>(() => undefined);
          }}
          onDone={jest.fn()}
          network="regtest"
          signing={{ note: null, onBack, onForm }}
        />
      </PasskeyWalletPage>,
    );
    await act(async () => undefined);
    const pageBack = () => fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    pageBack();
    expect(onBack).not.toHaveBeenCalled();
    expect(onForm).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('passkey-send-review')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await screen.findByRole('button', { name: 'Sending…' });
    pageBack();
    expect(onBack).toHaveBeenCalledTimes(1);
    // The payment still runs: no form is shown, so none is reported.
    expect(onForm).toHaveBeenCalledTimes(1);
  });

  it('confirms nothing a device signs when Back is pressed while the fees are read right before', async () => {
    const fees = deferred<typeof FEES>();
    const decisions: boolean[] = [];
    const loadFees = jest.fn(async () => FEES);
    await renderSend(
      async (_input, confirm) => {
        decisions.push(await confirm(REVIEW));
        throw coded('send-cancelled');
      },
      loadFees,
      undefined,
      { signing: { note: null, onBack: jest.fn(), onForm: jest.fn() } },
    );
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    loadFees.mockImplementationOnce(() => fees.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await act(async () => fees.resolve(FEES));
    expect(decisions).toEqual([false]);
    expect(screen.queryByTestId('passkey-send-review')).not.toBeInTheDocument();
    // The next review can be confirmed again.
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
  });

  // The page of a device account reads that account itself: the open wallet does not list the payment.
  it('follows a kept payment by the row its page hands in, and reads none of the open wallet', async () => {
    let row: { txid: string; status: string } | undefined;
    const submittedRow = jest.fn((_txid: string) => row as never);
    const failure = Object.assign(new Error('submit-unknown'), {
      code: 'submit-unknown',
      prepared: { prepare: { txid: 'device-tx' } },
    });
    const panel = () => (
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        resubmit={jest.fn()}
        onDone={jest.fn()}
        submittedRow={submittedRow}
        progress={{ status: 'failed', input: INPUT, review: REVIEW, error: paymentErrorText(failure), failure }}
      />
    );
    const view = render(panel());
    await act(async () => undefined);
    expect(submittedRow).toHaveBeenLastCalledWith('device-tx');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();

    row = { txid: 'device-tx', status: 'rejected' };
    await act(async () => view.rerender(panel()));
    expect(screen.getByText('Payment sent, outcome open')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();

    row = { txid: 'device-tx', status: 'confirmed' };
    await act(async () => view.rerender(panel()));
    expect(screen.getByText('Payment sent')).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    expect(mockFollowed).toEqual({ txid: undefined });
  });

  // A payment of a 2-of-3 wallet is signed step by step on the review, which says above and below it how it stands.
  it('shows what is said of a payment that is signed on the review, and only there', async () => {
    await renderSend(
      async (_input, confirm) => {
        await confirm(REVIEW);
        return new Promise<SendResult>(() => undefined);
      },
      undefined,
      undefined,
      { reviewStatus: <p>1 of 2 signatures</p>, reviewDetails: <p>Fee rate</p> },
    );
    enterAmount(ADDR, '15000');
    expect(screen.queryByText('1 of 2 signatures')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    expect(screen.getByText('1 of 2 signatures')).toBeInTheDocument();
    expect(screen.getByText('Fee rate')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(screen.getByText('1 of 2 signatures')).toBeInTheDocument();
  });

  it.each(['Confirmed', null])(
    'says of the sent payment what the view that follows it knows: %s',
    async (sentStatus) => {
      await renderSend(
        async (_input, confirm) => {
          await confirm(REVIEW);
          return { txid: 'abc123' };
        },
        undefined,
        undefined,
        { sentStatus },
      );
      enterAmount(ADDR, '15000');
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByTestId('passkey-send-review');
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' })));
      expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('abc123');
      expect(screen.queryByText('Waiting for confirmation')).not.toBeInTheDocument();
      expect(screen.queryByText('Status') !== null).toBe(sentStatus !== null);
      expect(screen.queryByText('Confirmed') !== null).toBe(sentStatus !== null);
    },
  );

  // What one payment can send is less than the balance of a 2-of-3 wallet: more is refused before wallet-api is asked.
  it.each([
    [true, true],
    [false, false],
    [undefined, false],
  ])('refuses more than one payment can send where that is what is available (%s)', async (availableOnly, refused) => {
    await renderSend(jest.fn(), undefined, undefined, { availableOnly, availableSats: '14999' });
    enterAmount(ADDR, '15000');
    expect(screen.queryByTestId('passkey-amount-over-balance') !== null).toBe(refused);
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(refused);
  });

  it('restores a confirmed payment while it submits and after it succeeds or fails', async () => {
    const fastInput: SendInput = { ...INPUT, feeRate: 'fast' };
    const pending = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'submitting', input: fastInput, review: REVIEW }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    expect(screen.getByLabelText(REVIEW.destination)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fast/ })).toHaveAttribute('aria-pressed', 'true');
    pending.unmount();

    const done = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'done', input: INPUT, review: REVIEW, result: { txid: 'restored-tx' } }}
      />,
    );
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('restored-tx');
    done.unmount();

    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'failed', input: INPUT, review: REVIEW, error: 'Broadcast failed' }}
      />,
    );
    const failed = screen.getByTestId('passkey-send-confirmed-error');
    expect(failed).toHaveTextContent('Broadcast failed');
    expect(failed).not.toHaveTextContent('The payment could not be prepared');
    expect(failed).not.toHaveTextContent('Nothing was sent');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(REVIEW.destination)).toBeInTheDocument();
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue(INPUT.amount);
    expect(screen.queryByTestId('passkey-send-confirmed-error')).not.toBeInTheDocument();
  });

  it.each([
    ['the network had taken', '2026-12-30T10:00:00.000Z'],
    ['without a known answer of the network', null],
  ])('shows a payment %s and refused later with an open outcome, and offers no new one', (_name, broadcastAt) => {
    const onDone = jest.fn();
    const panel = () => (
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={onDone}
        progress={{
          status: 'done',
          input: INPUT,
          review: REVIEW,
          result: { txid: 'taken-tx', alreadySubmitted: true },
        }}
      />
    );
    mockRow = { txid: 'taken-tx', status: broadcastAt ? 'broadcast' : 'queued', broadcastAt };
    const { rerender, unmount } = render(panel());
    try {
      expect(mockFollowed.txid).toBe('taken-tx');
      expect(screen.getByRole('heading', { level: 2, name: 'Payment sent' })).toBeInTheDocument();
      expect(screen.getByText('This payment was already submitted.')).toBeInTheDocument();

      mockRow = { ...mockRow, status: 'rejected' };
      rerender(panel());
      expect(screen.getByRole('heading', { level: 2, name: 'Payment sent, outcome open' })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(/It can still be confirmed, so please do not pay again/);
      expect(screen.getByText('Outcome open')).toBeInTheDocument();
      expect(screen.queryByText('Refused by the Bitcoin network')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('taken-tx');
      expect(document.querySelector('.passkey-send-done-check')).toBeNull();
      expect(screen.queryByText('This payment was already submitted.')).not.toBeInTheDocument();
      expect(screen.queryByText(/Nothing left your wallet/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      mockRow = undefined;
      unmount();
    }
  });

  it.each([
    ['confirmed', undefined, 'Confirmed'],
    ['replaced', { state: 'cancelled' }, 'Cancelled'],
    // Replaced by its faster version; wallet-api names no `currentTxid` while its bitcoinSpeedUp is off.
    ['replaced', undefined, 'Confirmed'],
    ['replaced', { state: 'confirmedFirst' }, 'Confirmed'],
    // Review 2 at b82aa665: the cancellation decides while wallet-api still names the payment `broadcast`, and over a
    // refusal by the network.
    ['broadcast', { state: 'cancelled' }, 'Cancelled'],
    ['broadcast', { state: 'pending' }, 'Cancelling…'],
    ['rejected', { state: 'cancelled' }, 'Cancelled'],
    ['rejected', { state: 'pending' }, 'Cancelling…'],
  ])('names a followed payment that is %s (cancellation %j), no longer as waiting', (status, cancellation, shown) => {
    const panel = () => (
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'done', input: INPUT, review: REVIEW, result: { txid: 'taken-tx' } }}
      />
    );
    mockRow = { txid: 'taken-tx', status: 'broadcast', broadcastAt: '2026-12-30T10:00:00.000Z' };
    const { rerender, unmount } = render(panel());
    try {
      expect(screen.getByText('Waiting for confirmation')).toBeInTheDocument();
      mockRow = { ...mockRow, status, cancellation };
      rerender(panel());
      // Review 2 at 292cb89e: heading, check mark and status name the same state. A cancellation is the heading itself,
      // without the check mark; a payment whose faster version is in a block stays «Payment sent».
      const cancelled = shown !== 'Confirmed';
      expect(screen.getAllByText(shown)).toHaveLength(cancelled ? 2 : 1);
      expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(cancelled ? shown : 'Payment sent');
      expect(screen.queryAllByText('Payment sent')).toHaveLength(cancelled ? 0 : 1);
      expect(document.querySelectorAll('.passkey-send-done-check')).toHaveLength(cancelled ? 0 : 1);
      expect(screen.queryByText(shown === 'Cancelled' ? 'Confirmed' : 'Cancelled')).not.toBeInTheDocument();
      expect(screen.queryByText('Waiting for confirmation')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } finally {
      mockRow = undefined;
      unmount();
    }
  });

  // The page has no bar on this step, so its heading is the name of the page: the document title follows it and never
  // keeps «Payment sent» over an open outcome or a cancellation.
  it.each([
    ['rejected', undefined, 'Payment sent, outcome open'],
    ['failed', undefined, 'Payment sent, outcome open'],
    ['broadcast', { state: 'pending' }, 'Cancelling…'],
    ['broadcast', { state: 'cancelled' }, 'Cancelled'],
    ['replaced', { state: 'cancelled' }, 'Cancelled'],
    ['confirmed', undefined, 'Payment sent'],
    ['replaced', { state: 'confirmedFirst' }, 'Payment sent'],
  ])(
    'names the document after the heading of a followed payment that is %s (cancellation %j)',
    (status, cancellation, title) => {
      const page = () => (
        <PasskeyWalletPage title="Send" onBack={jest.fn()}>
          <PasskeySendPanel
            loadFees={async () => FEES}
            send={jest.fn()}
            onDone={jest.fn()}
            progress={{ status: 'done', input: INPUT, review: REVIEW, result: { txid: 'taken-tx' } }}
          />
        </PasskeyWalletPage>
      );
      mockRow = { txid: 'taken-tx', status: 'broadcast', broadcastAt: '2026-12-30T10:00:00.000Z' };
      const { rerender, unmount } = render(page());
      try {
        expect(document.title).toBe('Payment sent · DFX Web Wallet');
        mockRow = { ...mockRow, status, cancellation };
        rerender(page());
        expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(title);
        expect(document.title).toBe(`${title} · DFX Web Wallet`);
        // A payment that is confirmed after all is named as sent again.
        mockRow = { ...mockRow, status: 'confirmed', cancellation: undefined };
        rerender(page());
        expect(document.title).toBe('Payment sent · DFX Web Wallet');
      } finally {
        mockRow = undefined;
        unmount();
      }
    },
  );

  it('shows a restored send-everything failure after confirm without another payment', () => {
    const send = jest.fn();
    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        progress={{
          status: 'failed',
          input: { ...INPUT, amount: 'max', feeRate: 'slow' },
          review: REVIEW,
          error: 'Broadcast failed',
        }}
      />,
    );
    const failed = screen.getByTestId('passkey-send-confirmed-error');
    expect(failed).toHaveTextContent('Broadcast failed');
    expect(failed).not.toHaveTextContent('Nothing was sent');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByText('The network fee is taken from the amount.')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Slow/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /Fast/ }));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Slow/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('updates the mounted submitting panel when the payment succeeds', async () => {
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();

    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'done', input: INPUT, review: REVIEW, result: { txid: 'completed-tx' } }}
      />,
    );

    expect(await screen.findByRole('status')).toHaveTextContent('Payment sent');
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('completed-tx');
    expect(screen.queryByRole('heading', { name: 'Sent' })).not.toBeInTheDocument();
  });

  it('updates the mounted submitting send-everything panel when the payment succeeds', async () => {
    const maxInput: SendInput = { ...INPUT, amount: 'max', feeRate: 'fast' };
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );

    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'done', input: maxInput, review: REVIEW, result: { txid: 'completed-max-tx' } }}
      />,
    );

    expect(await screen.findByRole('status')).toHaveTextContent('Payment sent');
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('completed-max-tx');
    expect(screen.getByText(`15000 sats`)).toBeInTheDocument();
    expect(screen.queryByText('The network fee is taken from the amount.')).not.toBeInTheDocument();
  });

  it('shows the real error when a mounted send-everything payment fails after confirm', async () => {
    const maxInput: SendInput = { ...INPUT, amount: 'max', feeRate: 'fast' };
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>();
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );

    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        progress={{ status: 'failed', input: maxInput, review: REVIEW, error: 'Broadcast failed' }}
      />,
    );

    const failed = await screen.findByTestId('passkey-send-confirmed-error');
    expect(failed).toHaveTextContent('Broadcast failed');
    expect(failed).not.toHaveTextContent('Nothing was sent');
    expect(failed).not.toHaveTextContent('The payment could not be prepared');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByText('The network fee is taken from the amount.')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fast/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('15000 sats')).toBeInTheDocument();
    expect(screen.getByText('141 sats')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Slow/ }));
    expect(send).not.toHaveBeenCalled();
  });

  it('retries send-everything and its fee when preparation fails before the review is accepted', async () => {
    const send = jest
      .fn<ReturnType<SendPayment>, Parameters<SendPayment>>()
      .mockImplementationOnce(async (_input, confirm) => {
        const accepted = await confirm(REVIEW);
        if (!accepted) throw new Error('superseded');
        return { txid: 'unused' };
      })
      .mockImplementationOnce(async () => {
        throw coded('BroadcastFailed', 502);
      })
      .mockImplementationOnce(async (_input, confirm) => {
        await confirm({ ...REVIEW, feeRate: FEES.rates.fast });
        return new Promise<{ txid: string }>(() => undefined);
      });
    render(
      <PasskeyWalletPage title="Send" onBack={jest.fn()}>
        <PasskeySendPanel loadFees={async () => FEES} send={send} onDone={jest.fn()} network="regtest" />
      </PasskeyWalletPage>,
    );
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: /Fast/ }));
    const alert = await screen.findByTestId('passkey-send-review-error');
    expect(alert).toHaveTextContent('The payment could not be prepared');
    expect(alert).toHaveTextContent('Nothing was sent. Try again.');
    expect(alert).toHaveTextContent('The payment was not sent. Please start it again.');
    expect(screen.queryByTestId('passkey-send-confirmed-error')).not.toBeInTheDocument();
    expect(send).toHaveBeenNthCalledWith(
      2,
      { destination: ADDR, amount: 'max', feeRate: 'fast' },
      expect.any(Function),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send).toHaveBeenNthCalledWith(
      3,
      { destination: ADDR, amount: 'max', feeRate: 'fast' },
      expect.any(Function),
    );
    expect(screen.getByRole('button', { name: /Fast/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('15000 sats')).toBeInTheDocument();
    expect(screen.getByText('141 sats')).toBeInTheDocument();
    expect(screen.queryByText('The network fee is taken from the amount.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('updates the mounted submitting panel with the refusal of the confirmed payment', async () => {
    const failedProgress = {
      status: 'failed' as const,
      input: INPUT,
      review: REVIEW,
      error: 'This payment expired before it was sent. Nothing left your wallet. Please start a new payment.',
    };
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();

    view.rerender(
      <PasskeySendPanel loadFees={async () => FEES} send={jest.fn()} onDone={jest.fn()} progress={failedProgress} />,
    );

    const failed = await screen.findByTestId('passkey-send-confirmed-error');
    expect(failed).toHaveTextContent('This payment expired before it was sent.');
    // A restored outcome carries only its text: no signed payment is held here, so there is no Try again.
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue(INPUT.amount);
  });

  it('shows the complete verified destination on the review screen', () => {
    const destination = 'bcrt1qstart-review-middle-marker-that-must-stay-visible-end';
    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{
          status: 'submitting',
          input: { ...INPUT, destination },
          review: { ...REVIEW, destination },
        }}
      />,
    );
    const shown = screen.getByLabelText(destination);
    expect(shown).toHaveClass('passkey-review-to', 'font-mono');
    expect(shown.querySelector('.addr-long')).toHaveTextContent('revi');
    expect(shown.querySelector('.addr-short')).toHaveTextContent('bcrt1qstar…ible-end');
    expect(shown).not.toHaveTextContent(destination);
  });

  it('keeps send-max when a fee change re-prepares the payment', async () => {
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (_input, confirm) => {
      const accepted = await confirm(REVIEW);
      if (!accepted) throw new Error('superseded');
      return new Promise<{ txid: string }>(() => undefined);
    });
    await renderSend(send);
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    expect(send).toHaveBeenNthCalledWith(
      1,
      { destination: ADDR, amount: 'max', feeRate: 'normal' },
      expect.any(Function),
    );

    fireEvent.click(screen.getByRole('button', { name: /Fast/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenNthCalledWith(
      2,
      { destination: ADDR, amount: 'max', feeRate: 'fast' },
      expect.any(Function),
    );
  });

  it('cancels review without signing and ignores its late result', async () => {
    let release: (value: { txid: string }) => void = () => undefined;
    const send: SendPayment = async (_input, confirm) => {
      void confirm(REVIEW);
      return new Promise((resolve) => (release = resolve));
    };
    await renderSend(send);
    enterAmount(ADDR, '1000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveFocus();
    await act(async () => release({ txid: 'late' }));
    expect(screen.queryByTestId('passkey-send-done')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByRole('button', { name: 'Enter' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
  });

  it('returns to the send-everything note after cancellation and shows an insufficient notice', async () => {
    const waiting: SendPayment = async (_input, confirm) => {
      await confirm(REVIEW);
      return new Promise<{ txid: string }>(() => undefined);
    };
    const first = await renderSend(waiting);
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('The network fee is taken from the amount.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    first.unmount();

    await renderSend(async () => {
      throw Object.assign(new Error('InsufficientFunds'), {
        statusCode: 422,
        code: 'InsufficientFunds',
        userMessage: 'The balance of this wallet is too small for this payment.',
        retryable: false,
      });
    });
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const failedAlert = await screen.findByTestId('passkey-send-review-error');
    expect(failedAlert).toHaveTextContent('The balance of this wallet is too small for this payment.');
    expect(failedAlert).not.toHaveTextContent('InsufficientFunds');
    expect(failedAlert.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('The network fee is taken from the amount.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
  });

  it("shows wallet-api's sentence for a refused prepare, never its code", async () => {
    // The shape of ApiException of @dfx.swiss/core with the fields of wallet-api's catalog.
    const refusal = Object.assign(new Error('InsufficientFunds'), {
      statusCode: 422,
      code: 'InsufficientFunds',
      userMessage: 'The balance of this wallet is too small for this payment.',
      retryable: false,
    });
    await renderSend(async () => {
      throw refusal;
    });
    enterAmount(ADDR, '1000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const alert = await screen.findByTestId('passkey-send-review-error');
    expect(alert).toHaveTextContent('The balance of this wallet is too small for this payment.');
    expect(alert).not.toHaveTextContent('InsufficientFunds');
    // wallet-api calls the refusal final: the same request cannot succeed, so the page offers no Try again.
    expect(alert).not.toHaveTextContent('Nothing was sent. Try again.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
  });

  it('keeps the payment on "Check the payment" when the balance is not enough, never an empty page', async () => {
    await renderSend(async () => {
      throw Object.assign(new Error('InsufficientFunds'), {
        statusCode: 422,
        code: 'InsufficientFunds',
        userMessage: 'Your balance is not enough for this amount and the network fee.',
        retryable: false,
      });
    });
    enterAmount(ADDR, '38181');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const alert = await screen.findByTestId('passkey-send-review-error');
    expect(alert).toHaveTextContent('Your balance is not enough for this amount and the network fee.');
    // The page still shows the payment the person asked for: the amount and the recipient, under the inline message.
    const review = screen.getByTestId('passkey-send-review');
    expect(within(review).getByText('Check the payment')).toBeInTheDocument();
    const request = within(review).getByTestId('passkey-send-review-request');
    expect(request).toHaveTextContent('38181 sats');
    expect(within(request).getByText('To')).toBeInTheDocument();
    expect(request.textContent?.replace(/\s/g, '')).toContain(ADDR);
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    // Back returns to the amount with the entry kept.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('38181');
  });

  it('offers Try again after a refused prepare only where wallet-api says the same request can succeed', async () => {
    const send = jest
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('AccountSyncPending'), {
          statusCode: 409,
          code: 'AccountSyncPending',
          userMessage: 'Your wallet is still being synchronised. Please try again in a few seconds.',
          retryable: true,
        }),
      )
      .mockImplementationOnce(async () => {
        throw new Error('stop');
      });
    await renderSend(send);
    enterAmount(ADDR, '1000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const alert = await screen.findByTestId('passkey-send-review-error');
    expect(alert).toHaveTextContent('Your wallet is still being synchronised. Please try again in a few seconds.');
    expect(alert).toHaveTextContent('Nothing was sent. Try again.');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("reads the payment error text from wallet-api's answer, else from the text of its code, never the code", () => {
    expect(
      paymentErrorText(
        Object.assign(new Error('x'), {
          statusCode: 422,
          code: 'InsufficientFunds',
          userMessage: 'Too small.',
          retryable: false,
        }),
      ),
    ).toBe('Too small.');
    expect(paymentErrorText(Object.assign(new Error('x'), { code: 'InsufficientFunds' }))).toBe(
      'Your balance is not enough for this (including the network fee).',
    );
    expect(paymentErrorText(Object.assign(new Error('x'), { code: 'submit-unknown' }))).toBe(
      'The payment may have been sent.',
    );
    expect(paymentErrorText(Object.assign(new Error('x'), { code: 'submit-refused' }))).toBe(
      'The payment was refused.',
    );
    expect(paymentErrorText(Object.assign(new Error('AmountBelowDust'), { code: 'AmountBelowDust' }))).toBe(
      'The amount is too small to send. Enter a larger amount.',
    );
    expect(paymentErrorText(new Error('Broadcast failed'))).toBe(
      'Something went wrong. Your bitcoin is safe. Please try again.',
    );
    expect(paymentErrorText(Object.assign(new Error('BadRequest'), { statusCode: 400, code: 'BadRequest' }))).toBe(
      'Something went wrong. Your bitcoin is safe. Please try again.',
    );
    expect(paymentErrorText(null)).toBe(paymentErrorText(undefined));
  });

  it('shows the wallet-api message as the extra line when preparation fails before a review exists', async () => {
    await renderSend(
      async () => {
        throw coded('AmountBelowDust');
      },
      () => Promise.reject(new Error('503')),
    );
    enterAmount(ADDR, '1000');
    expect(screen.getByText('Fee estimates are not available.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const alert = await screen.findByTestId('passkey-send-review-error');
    expect(alert).toHaveTextContent('The payment could not be prepared');
    expect(alert).toHaveTextContent('Nothing was sent. Try again.');
    expect(alert).toHaveTextContent('The amount is too small to send. Enter a larger amount.');
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    expect(screen.queryByText('Fee estimates are not available.')).not.toBeInTheDocument();
    expect(screen.queryByText('141 sats')).not.toBeInTheDocument();
  });

  it('shows an already-submitted result, copies the full id and calls onDone from Done', async () => {
    const txid = 'ab'.repeat(32);
    const onDone = jest.fn();
    const view = await renderSend(
      async (_input, confirm) => {
        await confirm(REVIEW);
        return { txid, alreadySubmitted: true };
      },
      undefined,
      onDone,
    );
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(await screen.findByText('This payment was already submitted.')).toBeInTheDocument();
    // The whole transaction ID, never shortened (the shared result of every network).
    expect(screen.getByTestId('passkey-send-txid').textContent).toBe(txid);
    expect(screen.queryByRole('button', { name: 'Save address to address book' })).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy transaction ID' })));
    expect(mockWriteText).toHaveBeenCalledWith(txid);
    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={onDone}
        network="regtest"
        progress={{ status: 'done', input: INPUT, review: REVIEW, result: { txid, alreadySubmitted: true } }}
      />,
    );
    expect(screen.getByTestId('passkey-send-copy-status')).toHaveTextContent('Transaction ID copied');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('copies the transaction id from an icon button in the done facts', async () => {
    const txid = 'ab'.repeat(32);
    const view = await renderSend(async (_input, confirm) => {
      await confirm(REVIEW);
      return { txid };
    });
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    const id = await screen.findByTestId('passkey-send-txid');
    expect(id).toHaveClass('break-all', 'font-mono', 'min-w-0');
    expect(id).toHaveClass('text-sm', 'font-normal');
    // The result shows the recipient and the transaction in full: nothing cuts them (no ellipsis, no single line).
    const to = screen.getByTestId('passkey-send-done-to');
    for (const value of [id, to]) {
      expect(value).not.toHaveClass('truncate');
      expect(value).not.toHaveClass('whitespace-nowrap');
      expect(value).not.toHaveClass('text-ellipsis');
      expect(value).toHaveClass('block', 'min-w-0');
      expect(value.textContent).not.toContain('…');
    }
    // The ID wraps anywhere (it has no spaces), the address between its groups of four.
    expect(id).toHaveClass('break-all');
    expect(to).toHaveClass('break-words');
    expect(id.textContent).toBe(txid);
    expect(to.textContent?.replace(/ /g, '')).toBe(ADDR);
    expect(to).toHaveAttribute('aria-label', ADDR);
    const copy = screen.getByRole('button', { name: 'Copy transaction ID' });
    expect(copy.textContent ?? '').not.toMatch(/\S/);
    expect(copy.querySelector('svg')).not.toBeNull();
    expect(copy).toHaveClass('h-9', 'w-9');
    expect(copy.closest('dl')).toHaveClass('overflow-hidden', 'rounded-[16px]', 'bg-dfxGray-300');
    expect(copy.closest('dl')?.parentElement).toHaveClass('passkey-send-done-content', 'grid-cols-1');
    const line = screen.getByTestId('passkey-send-copy-status');
    expect(line).toHaveAttribute('aria-live', 'polite');
    expect(line).toBeEmptyDOMElement();
    await act(async () => fireEvent.click(copy));
    expect(mockWriteText).toHaveBeenCalledWith(txid);
    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        network="regtest"
        progress={{ status: 'done', input: INPUT, review: REVIEW, result: { txid } }}
      />,
    );
    // Visible and announced: a live line under the facts, not only a hidden one; "Payment sent" stays the only status.
    expect(screen.getByTestId('passkey-send-copy-status')).toHaveTextContent('Transaction ID copied');
    expect(screen.getByTestId('passkey-send-copy-status')).not.toHaveClass('sr-only');
    expect(screen.getByRole('status')).toHaveTextContent('Payment sent');
    expect(screen.getByRole('button', { name: 'Copy transaction ID' })).toBeInTheDocument();
  });

  it.each([
    'The network fee rate of this payment is above the current fast rate.',
    'The network fee of this payment is too high for its amount.',
    'The prepared payment pays to an address type this wallet cannot size.',
    'The prepared payment does not match your request. Nothing was signed.',
  ])('adds the wallet-api check %s under the generic review notice', async (message) => {
    await renderSend(async () => {
      throw new Error(message);
    });
    enterAmount(ADDR, '1000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const notice = await screen.findByTestId('passkey-send-review-error');
    expect(notice.querySelector('strong')).toHaveTextContent('The payment could not be prepared');
    expect(notice).toHaveTextContent('Nothing was sent. Try again.');
    expect(notice).toHaveTextContent(message);
    expect(screen.queryByTestId('passkey-send-confirmed-error')).not.toBeInTheDocument();
    expect(screen.queryByText(/sat\/vB/)).not.toBeInTheDocument();
  });

  it('shows a destination rejection under the review notice', async () => {
    await renderSend(async () => {
      throw coded('DestinationInvalid', 400);
    });
    enterAmount(ADDR, '1000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const notice = await screen.findByTestId('passkey-send-review-error');
    expect(notice.querySelector('strong')).toHaveTextContent('The payment could not be prepared');
    expect(notice).toHaveTextContent('Nothing was sent. Try again.');
    expect(notice).toHaveTextContent('This is not a valid address. Check it and try again.');
    expect(notice.querySelectorAll('p')).toHaveLength(2);
    expect(screen.queryByTestId('passkey-send-confirmed-error')).not.toBeInTheDocument();
  });

  it('does not repeat the general sentence under the review notice', async () => {
    await renderSend(async () => {
      throw new Error('raw text of an error without a code');
    });
    enterAmount(ADDR, '1000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const notice = await screen.findByTestId('passkey-send-review-error');
    expect(notice.querySelector('strong')).toHaveTextContent('The payment could not be prepared');
    expect(notice).toHaveTextContent('Nothing was sent. Try again.');
    expect(notice).not.toHaveTextContent('Something went wrong. Your bitcoin is safe. Please try again.');
    expect(notice).not.toHaveTextContent('raw text of an error without a code');
    expect(notice.querySelectorAll('p')).toHaveLength(1);
  });

  it('does not start another payment from a fee button after confirmation failed', () => {
    const send = jest.fn();
    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        progress={{ status: 'failed', input: INPUT, review: REVIEW, error: 'Broadcast failed' }}
      />,
    );
    expect(screen.getByTestId('passkey-send-confirmed-error')).toHaveTextContent('Broadcast failed');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByText('Nothing was sent')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Normal/ }));
    fireEvent.click(screen.getByRole('button', { name: /Slow/ }));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Normal/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Slow/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it('clears the previous review when a fee change cannot be prepared', async () => {
    const send = jest
      .fn<ReturnType<SendPayment>, Parameters<SendPayment>>()
      .mockImplementationOnce(async (_input, confirm) => {
        const accepted = await confirm(REVIEW);
        if (!accepted) throw new Error('superseded');
        return { txid: 'unused' };
      })
      .mockImplementationOnce(async () => {
        throw new Error('Rate unavailable');
      })
      .mockImplementationOnce(async () => {
        throw new Error('Rate unavailable');
      });
    await renderSend(send);
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    expect(screen.getByText('15000 sats')).toBeInTheDocument();
    expect(screen.getByText('141 sats')).toBeInTheDocument();
    // The review shows what wallet-api returns; it adds up no total of its own.
    expect(screen.queryByText('Total')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Fast/ }));
    const alert = await screen.findByTestId('passkey-send-review-error');
    expect(alert).toHaveTextContent('The payment could not be prepared');
    expect(alert).toHaveTextContent('Nothing was sent. Try again.');
    // The review of the earlier rate is gone (no fee of it); what was asked for stays: the amount and the recipient.
    expect(within(screen.getByTestId('passkey-send-review-request')).getByText('15000 sats')).toBeInTheDocument();
    expect(screen.queryByText('141 sats')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Fast/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send).toHaveBeenNthCalledWith(
      3,
      { destination: ADDR, amount: '15000', feeRate: 'fast' },
      expect.any(Function),
    );
  });

  it('clears the previous review when preparing an edited amount fails', async () => {
    const send = jest
      .fn<ReturnType<SendPayment>, Parameters<SendPayment>>()
      .mockImplementationOnce(async (_input, confirm) => {
        const accepted = await confirm(REVIEW);
        if (!accepted) throw new Error('superseded');
        return { txid: 'unused' };
      })
      .mockImplementationOnce(async () => {
        throw coded('AmountBelowDust');
      })
      .mockImplementationOnce(async () => {
        throw coded('AmountBelowDust');
      });
    await renderSend(send);
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    expect(screen.getByText('15000 sats')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '20000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const alert = await screen.findByTestId('passkey-send-review-error');
    expect(alert).toHaveTextContent('The payment could not be prepared');
    expect(alert).toHaveTextContent('Nothing was sent. Try again.');
    expect(alert).toHaveTextContent('The amount is too small to send. Enter a larger amount.');
    expect(screen.queryByText('15000 sats')).not.toBeInTheDocument();
    expect(screen.queryByText('141 sats')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Normal/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send).toHaveBeenNthCalledWith(
      3,
      { destination: ADDR, amount: '20000', feeRate: 'normal' },
      expect.any(Function),
    );
  });

  it('tries the same whole amount again when preparation fails before the review is accepted', async () => {
    const send = jest
      .fn<ReturnType<SendPayment>, Parameters<SendPayment>>()
      .mockImplementationOnce(async () => {
        throw coded('BroadcastFailed', 502);
      })
      .mockImplementationOnce(() => new Promise<never>(() => undefined));
    await renderSend(send);
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const failed = await screen.findByTestId('passkey-send-review-error');
    expect(failed).toHaveTextContent('The payment could not be prepared');
    expect(failed).toHaveTextContent('Nothing was sent. Try again.');
    expect(failed).toHaveTextContent('The payment was not sent. Please start it again.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: '15000', feeRate: 'normal' },
      expect.any(Function),
    );
    expect(screen.getByLabelText('Amount (sats)')).toBeDisabled();
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('15000');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('restores a failed payment as its notice without a retry', () => {
    const send = jest.fn();
    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        onDone={jest.fn()}
        progress={{ status: 'failed', input: INPUT, review: REVIEW, error: 'The payment was refused.' }}
      />,
    );
    expect(screen.getByTestId('passkey-send-confirmed-error')).toHaveTextContent('The payment was refused.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the verified facts when sending fails after confirmation', async () => {
    await renderSend(
      async (_input, confirm) => {
        await confirm(REVIEW);
        throw coded('BroadcastFailed', 502);
      },
      () => Promise.reject(new Error('503')),
    );
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    const alert = await screen.findByTestId('passkey-send-confirmed-error');
    expect(alert).toHaveTextContent('The payment was not sent. Please start it again.');
    expect(alert).not.toHaveTextContent('The payment could not be prepared');
    expect(alert).not.toHaveTextContent('Nothing was sent');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(ADDR)).toBeInTheDocument();
    // The review shows what wallet-api returns; it adds up no total of its own.
    expect(screen.queryByText('Total')).not.toBeInTheDocument();
    expect(screen.getByText('Fee estimates are not available.')).toBeInTheDocument();
    expect(screen.queryByText(/sat\/vB/)).not.toBeInTheDocument();
  });

  // @dfx.swiss/wallet 2.0.0-beta.10 (DFXswiss/packages#405): after the review and the passkey ceremony the device
  // re-checks the prepared payment (expired, changed) and runs the app's check (the session still open); each refusal
  // signed nothing and released the payment. The send shows its text, never the general sentence, and offers no Try again
  // of a payment that was never signed.
  it.each<[string, string]>([
    [
      'prepare-changed',
      'The payment no longer matches what you confirmed. Nothing was sent. Please start the payment again.',
    ],
    ['sign-check-refused', 'This payment can no longer be signed. Nothing was sent. Please start it again.'],
  ])('shows the refusal %s of the device before the signature after a confirmed send', async (code, text) => {
    await renderSend(async (_input, confirm) => {
      await confirm(REVIEW);
      throw Object.assign(new Error(`internal detail of ${code}`), { code });
    });
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    const alert = await screen.findByTestId('passkey-send-confirmed-error');
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent('Something went wrong');
    expect(alert).not.toHaveTextContent('internal detail');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('declines an open review and drops fee results on unmount', async () => {
    const accepted = deferred<boolean>();
    const fees = deferred<SendFees>();
    const send: SendPayment = async (_input, confirm) => {
      accepted.resolve(await confirm(REVIEW));
      return { txid: 'never' };
    };
    const view = await renderSend(send, () => fees.promise);
    enterAmount(ADDR, '1000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    view.unmount();
    await act(async () => fees.resolve(FEES));
    await expect(accepted.promise).resolves.toBe(false);
    expect(screen.queryByText('Fee estimates are not available.')).not.toBeInTheDocument();

    const failedFees = deferred<SendFees>();
    const second = await renderSend(jest.fn(), () => failedFees.promise);
    second.unmount();
    await act(async () => failedFees.reject(new Error('offline')));
    expect(screen.queryByText('Fee estimates are not available.')).not.toBeInTheDocument();
  });

  it('rejects a confirmation callback that arrives after unmounting during preparation', async () => {
    let confirmAfterUnmount: Parameters<SendPayment>[1] | undefined;
    const send: SendPayment = async (_input, confirm) => {
      confirmAfterUnmount = confirm;
      return new Promise<{ txid: string }>(() => undefined);
    };
    const view = await renderSend(send);
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    if (!confirmAfterUnmount) throw new Error('Missing confirmation callback');
    view.unmount();
    await expect(confirmAfterUnmount(REVIEW)).resolves.toBe(false);
  });

  it('puts one send step title in the page bar and drops that bar after sending', async () => {
    const onBack = jest.fn();
    const send: SendPayment = async (_input, confirm) => {
      const accepted = await confirm(REVIEW);
      if (!accepted) throw new Error('cancelled');
      return { txid: 'kept-tx' };
    };
    const view = render(
      <PasskeyWalletPage title="Send Bitcoin to an address" onBack={onBack}>
        <PasskeySendPanel loadFees={async () => FEES} send={send} onDone={jest.fn()} network="regtest" />
      </PasskeyWalletPage>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Send' })).toHaveFocus();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Send Bitcoin to an address' })).not.toBeInTheDocument();
    expect(document.title).toBe('Send · DFX Web Wallet');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);

    enterAmount(ADDR, '15000');
    const amountHeading = screen.getByRole('heading', { level: 1, name: 'Send' });
    expect(amountHeading.closest('section')).toHaveClass('sm:mt-[calc(24px_-_var(--dfx-page-padding-top,20px))]');
    expect(screen.getByLabelText('Amount (sats)')).toHaveFocus();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByText(SHORT_ADDR)).toBeInTheDocument();
    expect(document.title).toBe('Send · DFX Web Wallet');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Enter' })).toBeInTheDocument();
    expect(screen.getByRole('region')).not.toHaveClass('sm:mt-[calc(24px_-_var(--dfx-page-padding-top,20px))]');

    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    const reviewHeading = screen.getByRole('heading', { level: 1, name: 'Check the payment' });
    expect(reviewHeading).toHaveFocus();
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-send-review')).not.toContainElement(reviewHeading);
    expect(screen.getByTestId('passkey-send-review')).toHaveClass('group', 'data-[send-desk]:min-h-0');
    expect(screen.getByTestId('passkey-send-review')).not.toHaveClass('sm:min-h-0');
    expect(screen.getAllByText('Network fee').length).toBeGreaterThan(1);
    expect(screen.queryByText('Speed')).not.toBeInTheDocument();
    expect(screen.queryByText('Change back to your wallet')).not.toBeInTheDocument();
    expect(screen.getByLabelText(ADDR)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Payment sent' })).toHaveFocus();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Payment sent' })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('kept-tx');
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-send-done')).toHaveClass('group', 'data-[send-desk]:justify-center');
    expect(screen.getByTestId('passkey-send-done').className).not.toContain('100dvh');
    expect(screen.getByRole('button', { name: 'Done' }).parentElement).toHaveClass('group-data-[send-desk]:mt-0');
    expect(screen.getByRole('button', { name: 'Done' }).parentElement).not.toHaveClass('sm:mt-0');
    expect(screen.queryByRole('button', { name: 'Save address to address book' })).not.toBeInTheDocument();
    expect(document.title).toBe('Payment sent · DFX Web Wallet');

    view.unmount();
  });

  it('returns a preparing send to the scanner from the page Back control', async () => {
    const onBack = jest.fn();
    let rejectSend: (reason?: unknown) => void = () => undefined;
    const send: SendPayment = () =>
      new Promise<SendResult>((_resolve, reject) => {
        rejectSend = reject;
      });
    render(
      <PasskeyWalletPage title="Send" onBack={onBack}>
        <PasskeySendPanel loadFees={async () => FEES} send={send} onDone={jest.fn()} network="regtest" />
      </PasskeyWalletPage>,
    );
    enterAmount(ADDR, '1000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Enter' })).toBeInTheDocument();
    await act(async () => rejectSend(new Error('Broadcast failed')));
    expect(screen.queryByTestId('passkey-send-review-error')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-send-confirmed-error')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter' })).toBeInTheDocument();
  });

  it('returns from the payment review to the amount step from the page Back control', async () => {
    const onBack = jest.fn();
    const send: SendPayment = async (_input, confirm) => {
      const accepted = await confirm(REVIEW);
      if (!accepted) throw new Error('cancelled');
      return { txid: 'kept-tx' };
    };
    render(
      <PasskeyWalletPage title="Send" onBack={onBack}>
        <PasskeySendPanel loadFees={async () => FEES} send={send} onDone={jest.fn()} network="regtest" />
      </PasskeyWalletPage>,
    );
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    const backs = screen.getAllByRole('button', { name: 'Back' });
    expect(backs[0]).toBeEnabled();
    fireEvent.click(backs[0]);
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('15000');
    expect(screen.queryByTestId('passkey-send-review')).not.toBeInTheDocument();
  });

  it('focuses nothing when a confirmed send failure is shown with the title in the content', () => {
    render(
      <PasskeyWalletPage title="Send" titleInContent onBack={jest.fn()}>
        <PasskeySendPanel
          loadFees={async () => FEES}
          send={jest.fn()}
          onDone={jest.fn()}
          progress={{ status: 'failed', input: INPUT, review: REVIEW, error: 'Broadcast failed' }}
        />
      </PasskeyWalletPage>,
    );
    expect(document.getElementById('passkey-wallet-page-title')).toBeNull();
    const failed = screen.getByTestId('passkey-send-confirmed-error');
    expect(failed).toHaveTextContent('Broadcast failed');
    expect(failed).not.toHaveTextContent('Nothing was sent');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });

  it('keeps the review heading and both Back controls disabled while a restored send is still submitting', () => {
    const onBack = jest.fn();
    const view = render(
      <PasskeyWalletPage title="Send Bitcoin to an address" busy onBack={onBack}>
        <PasskeySendPanel
          loadFees={async () => FEES}
          send={jest.fn()}
          onDone={jest.fn()}
          progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
        />
      </PasskeyWalletPage>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.getByTestId('passkey-send-review')).not.toContainElement(
      screen.getByRole('heading', { name: 'Check the payment' }),
    );
    const backs = screen.getAllByRole('button', { name: 'Back' });
    expect(backs).toHaveLength(2);
    expect(backs[0]).toBeDisabled();
    expect(backs[1]).toBeDisabled();
    fireEvent.click(backs[0]);
    fireEvent.click(backs[1]);
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    expect(screen.getByLabelText(REVIEW.destination)).toBeInTheDocument();
    expect(screen.getAllByText('Network fee').length).toBeGreaterThan(1);
    expect(screen.queryByText('Change back to your wallet')).not.toBeInTheDocument();

    view.rerender(
      <PasskeyWalletPage title="Send Bitcoin to an address" onBack={onBack}>
        <p>left the send flow</p>
      </PasskeyWalletPage>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Send Bitcoin to an address' })).toBeInTheDocument();
    expect(screen.getByText('left the send flow')).toBeInTheDocument();
  });
});

describe('PasskeySendPanel after a failed submit', () => {
  // What BitcoinSend throws after signing: the documented code with the kept payment.
  const submitError = (code: string, refusal?: { userMessage: string; retryable: boolean }) =>
    Object.assign(new Error('submit failed'), {
      code,
      prepared: { prepare: { prepareId: 'prep-1' } },
      signed: { txid: 'b'.repeat(64), hex: '02ab' },
      ...(refusal ? { refusal: { statusCode: 409, code: 'X', ...refusal } } : {}),
    });
  type Resubmit = jest.Mock<ReturnType<ResubmitPayment>, Parameters<ResubmitPayment>>;

  async function failAfterConfirm(error: unknown, resubmit?: Resubmit, everything = false, onLeave?: () => void) {
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (_input, confirm) => {
      await confirm(REVIEW);
      throw error;
    });
    const view = await renderSend(send, undefined, undefined, resubmit ? { resubmit, onLeave } : undefined);
    enterAmount(ADDR, everything ? '' : '15000');
    if (everything) fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    const notice = await screen.findByTestId('passkey-send-confirmed-error');
    return { send, view, notice };
  }

  it('submits the same signed payment again after an unknown outcome and never starts a second send', async () => {
    const failure = submitError('submit-unknown');
    const resubmit: Resubmit = jest.fn(async () => ({ txid: 'c'.repeat(64), alreadySubmitted: true }));
    const { send, notice } = await failAfterConfirm(failure, resubmit);
    expect(notice).toHaveTextContent('The payment may have been sent.');
    expect(notice).toHaveTextContent('Try again submits this same payment again.');
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    expect(await screen.findByText('This payment was already submitted.')).toBeInTheDocument();
    expect(resubmit).toHaveBeenCalledTimes(1);
    expect(resubmit).toHaveBeenCalledWith(failure, INPUT, REVIEW);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('shows the outcome in place of the failure once the caller knows that the payment was sent', async () => {
    const settled = { txid: 'b'.repeat(64), alreadySubmitted: true };
    const { send, view } = await failAfterConfirm(submitError('submit-unknown'), jest.fn());
    const panel = (outcome?: typeof settled) => (
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        resubmit={jest.fn()}
        settled={outcome}
      />
    );
    view.rerender(panel());
    expect(screen.getByTestId('passkey-send-confirmed-error')).toBeInTheDocument();
    view.rerender(panel(settled));
    expect(await screen.findByText('This payment was already submitted.')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-send-confirmed-error')).not.toBeInTheDocument();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('leaves the form alone where a settled payment is named before any submit failed', async () => {
    await renderSend(jest.fn(), undefined, undefined, { settled: { txid: 'b'.repeat(64), alreadySubmitted: true } });
    expect(screen.getByRole('button', { name: 'Enter' })).toBeInTheDocument();
    expect(screen.queryByText('This payment was already submitted.')).not.toBeInTheDocument();
  });

  // The view names what became of the payment (`settled`); the account of the open wallet does not list it.
  it('does not follow a kept payment whose view follows it itself', async () => {
    const txid = 'd'.repeat(64);
    const failure = Object.assign(submitError('submit-unknown'), {
      prepared: { prepare: { prepareId: 'prep-1', txid } },
    });
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (_input, confirm) => {
      await confirm(REVIEW);
      throw failure;
    });
    await renderSend(send, undefined, undefined, { resubmit: jest.fn(), sentStatus: 'Waiting for confirmation' });
    enterAmount(ADDR, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(await screen.findByTestId('passkey-send-confirmed-error')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(mockFollowed.txid).toBeUndefined();
  });

  // The kept payment is followed by the transaction it was prepared as: once wallet-api names it, it was sent.
  it('shows a kept payment as sent once wallet-api names its prepared transaction, without Try again', async () => {
    const txid = 'd'.repeat(64);
    const failure = Object.assign(submitError('submit-unknown'), {
      prepared: { prepare: { prepareId: 'prep-1', txid } },
    });
    const resubmit: Resubmit = jest.fn();
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (_input, confirm) => {
      await confirm(REVIEW);
      throw failure;
    });
    mockRow = { txid, status: 'broadcast', broadcastAt: '2026-12-30T10:00:00.000Z' };
    try {
      await renderSend(send, undefined, undefined, { resubmit });
      enterAmount(ADDR, '15000');
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByTestId('passkey-send-review');
      fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
      expect(await screen.findByText('This payment was already submitted.')).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 2, name: 'Payment sent' })).toBeInTheDocument();
      expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent(txid);
      expect(mockFollowed.txid).toBe(txid);
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-send-confirmed-error')).not.toBeInTheDocument();
      expect(resubmit).not.toHaveBeenCalled();
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      mockRow = undefined;
    }
  });

  it("shows wallet-api's refusal and offers Try again only while wallet-api says it can succeed", async () => {
    const unresolved =
      'Another payment from your account is still being sent. Please wait until it is sent or has failed.';
    const expired = 'This payment expired before it was sent. Nothing left your wallet. Please start a new payment.';
    const resubmit: Resubmit = jest
      .fn()
      .mockRejectedValueOnce(submitError('submit-refused', { userMessage: expired, retryable: false }));
    const { send, notice } = await failAfterConfirm(
      submitError('submit-refused', { userMessage: unresolved, retryable: true }),
      resubmit,
    );
    expect(notice).toHaveTextContent(unresolved);
    expect(notice).not.toHaveTextContent('PaymentUnresolved');
    // wallet-api's sentence says what to do; the resubmit hint belongs to an unknown outcome only.
    expect(notice).not.toHaveTextContent('Try again submits this same payment again.');

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByTestId('passkey-send-confirmed-error')).toHaveTextContent(expired));
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(resubmit).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('15000');
    expect(screen.queryByTestId('passkey-send-confirmed-error')).not.toBeInTheDocument();
  });

  it('names the reason of a refused submit without wallet-api sentence by its code, translated', async () => {
    const reason = 'The payment was not sent. Please start it again.';
    mockTranslations.set(reason, 'Die Zahlung wurde nicht gesendet. Bitte starte sie neu.');
    try {
      const refused = Object.assign(submitError('submit-refused'), { cause: coded('BroadcastRejected', 422) });
      const { notice } = await failAfterConfirm(refused, jest.fn());
      expect(notice).toHaveTextContent('The payment was refused.');
      expect(notice).toHaveTextContent('Die Zahlung wurde nicht gesendet. Bitte starte sie neu.');
      expect(notice).not.toHaveTextContent(reason);
      expect(notice).not.toHaveTextContent('BroadcastRejected');
    } finally {
      mockTranslations.clear();
    }
  });

  // A prepared payment has no time limit (no clock is read for it); only an answer that it can no longer be sent ends it:
  // a newer prepare on another device or after a closed page, a spent input, a fee that is too low, or the time limit of
  // an older wallet-api. Nothing was sent then, and the panel prepares the same payment again, once.
  describe('a prepared payment that can no longer be sent', () => {
    // Each call of the send answers one run: its review and how it ends after the confirmation.
    type Run = { review: SendReview; end?: unknown };
    async function startRuns(runs: Run[], amount = '15000', resubmit?: Resubmit) {
      const confirmed: SendReview[] = [];
      const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (_input, confirm) => {
        const run = runs[send.mock.calls.length - 1];
        if (!(await confirm(run.review))) throw coded('send-cancelled');
        confirmed.push(run.review);
        if (run.end !== undefined) throw run.end;
        return { txid: 'c'.repeat(64) };
      });
      const view = await renderSend(send, undefined, undefined, resubmit ? { resubmit } : undefined);
      enterAmount(ADDR, amount === 'max' ? '' : amount);
      if (amount === 'max') fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByTestId('passkey-send-review');
      return { send, confirmed, view };
    }
    const confirmReview = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    const settled = () => act(async () => undefined);

    it.each<[string, unknown]>([
      ['before the signature (410)', coded('PrepareExpired', 410)],
      ['before the signature (404)', coded('PrepareNotFound', 404)],
      ['by the wallet package on this device', coded('prepare-expired')],
      ['at the submit', Object.assign(submitError('submit-refused'), { cause: coded('PrepareExpired', 410) })],
      [
        'in the confirmation with a hardware key',
        Object.assign(coded('confirmation-failed'), { cause: coded('PrepareExpired', 410) }),
      ],
    ])('is prepared again with its new fee and sent only after a new confirmation: %s', async (_when, end) => {
      const risen = { ...REVIEW, fee: 300 };
      const { send, confirmed } = await startRuns([{ review: REVIEW, end }, { review: risen }]);
      confirmReview();
      const note = await screen.findByTestId('passkey-send-prepared-again');
      expect(note).toHaveTextContent('This payment had to be prepared again. Nothing was sent.');
      expect(note).toHaveTextContent('The network fee changed from');
      expect(note).not.toHaveTextContent('The amount changed');
      await settled();
      // The same amount, destination and fee choice; the new payment waits for its own confirmation.
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
      expect(confirmed).toEqual([REVIEW]);
      expect(screen.queryByTestId('passkey-send-confirmed-error')).not.toBeInTheDocument();

      confirmReview();
      expect(await screen.findByTestId('passkey-send-done')).toBeInTheDocument();
      expect(confirmed).toEqual([REVIEW, risen]);
      expect(send).toHaveBeenCalledTimes(2);
    });

    it.each<[string, unknown, string]>([
      [
        'a newer payment, before the signature',
        Object.assign(coded('PrepareExpired', 410), { reason: 'superseded' }),
        'A newer payment was prepared in this wallet, for example on another device.',
      ],
      [
        'spent Bitcoin, by the wallet package',
        Object.assign(coded('prepare-expired'), {
          cause: Object.assign(coded('PrepareExpired', 410), { reason: 'inputsSpent' }),
        }),
        'Another payment already used the Bitcoin chosen for it.',
      ],
      [
        'a fee that is too low, at the submit',
        submitError('submit-refused', {
          code: 'PrepareExpired',
          userMessage: 'x',
          retryable: false,
          reason: 'feeTooLow',
        }),
        'The Bitcoin network no longer accepts the previous network fee.',
      ],
    ])('names the cause beside the new fee: %s', async (_cause, end, sentence) => {
      const { send, confirmed } = await startRuns([{ review: REVIEW, end }, { review: { ...REVIEW, fee: 300 } }]);
      confirmReview();
      const note = await screen.findByTestId('passkey-send-prepared-again');
      expect(note).toHaveTextContent(`Check it and confirm again. ${sentence} The network fee changed from`);
      await settled();
      expect(send).toHaveBeenCalledTimes(2);
      expect(confirmed).toEqual([REVIEW]);
    });

    // A refusal of the node does not prove that no node has the payment: one prepared again could pay twice.
    it.each(['feeTooLow', 'inputsSpent'])(
      'is not prepared again when the node refuses its submit: %s',
      async (reason) => {
        const end = submitError('submit-refused', {
          code: 'BroadcastRejected',
          userMessage: 'The Bitcoin network refused this payment.',
          retryable: false,
          reason,
        });
        const { send } = await startRuns([{ review: REVIEW, end }]);
        confirmReview();
        await screen.findByTestId('passkey-send-confirmed-error');
        await settled();
        expect(send).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('passkey-send-prepared-again')).not.toBeInTheDocument();
      },
    );

    it.each(['feeTooLow', 'inputsSpent'])('is not prepared again when Try again is refused: %s', async (reason) => {
      const refused = submitError('submit-refused', {
        code: 'BroadcastRejected',
        userMessage: 'The Bitcoin network refused this payment.',
        retryable: false,
        reason,
      });
      const resubmit: Resubmit = jest.fn().mockRejectedValueOnce(refused);
      const { send } = await startRuns([{ review: REVIEW, end: submitError('submit-unknown') }], '15000', resubmit);
      confirmReview();
      await screen.findByTestId('passkey-send-confirmed-error');
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() =>
        expect(screen.getByTestId('passkey-send-confirmed-error')).toHaveTextContent(
          'The Bitcoin network refused this payment.',
        ),
      );
      await settled();
      expect(send).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('passkey-send-prepared-again')).not.toBeInTheDocument();
    });

    it('is not prepared again when the quote of its payment request ended', async () => {
      const end = Object.assign(coded('prepare-expired'), { cause: coded('OpenCryptoPayExpired', 410) });
      const { send } = await startRuns([{ review: REVIEW, end }]);
      confirmReview();
      expect(await screen.findByTestId('passkey-send-confirmed-error')).toHaveTextContent('Please start it again.');
      await settled();
      expect(send).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('passkey-send-prepared-again')).not.toBeInTheDocument();
    });

    // Another payment of the account, another payment of the same payment request, or an address that is not synced.
    it.each([
      'PaymentUnresolved',
      'OpenCryptoPayUnresolved',
      'OpenCryptoPayNotRecoverable',
      'AccountSyncPending',
      'TooManyAddresses',
    ])('is not prepared again for a refusal that does not end it (%s)', async (code) => {
      const { send } = await startRuns([{ review: REVIEW, end: coded(code, 409) }]);
      confirmReview();
      expect(await screen.findByTestId('passkey-send-confirmed-error')).not.toHaveTextContent(/passkey/i);
      await settled();
      expect(send).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('passkey-send-prepared-again')).not.toBeInTheDocument();
    });

    it('names the changed amount of a payment that sends everything', async () => {
      const less = { ...REVIEW, amount: 14_800, fee: 341 };
      const { send } = await startRuns(
        [{ review: REVIEW, end: coded('PrepareExpired', 410) }, { review: less }],
        'max',
      );
      confirmReview();
      const note = await screen.findByTestId('passkey-send-prepared-again');
      expect(note).toHaveTextContent('The amount changed from');
      expect(note).toHaveTextContent('The network fee changed from');
      expect(send.mock.calls[1][0].amount).toBe('max');
    });

    it('names no change when the new payment has the same figures', async () => {
      await startRuns([{ review: REVIEW, end: coded('PrepareExpired', 410) }, { review: REVIEW }]);
      confirmReview();
      expect(await screen.findByTestId('passkey-send-prepared-again')).not.toHaveTextContent('changed');
    });

    const expired = { code: 'PrepareExpired', userMessage: 'This payment has expired.', retryable: false };
    it.each<[string, unknown]>([
      ['before the signature', coded('PrepareExpired', 410)],
      ["at the submit, with wallet-api's own sentence", submitError('submit-refused', expired)],
    ])(
      'is not prepared a third time by itself: a second end %s shows the message and Try again',
      async (_when, end) => {
        const { send } = await startRuns([{ review: REVIEW, end }, { review: REVIEW, end }, { review: REVIEW }]);
        confirmReview();
        await screen.findByTestId('passkey-send-prepared-again');
        confirmReview();
        const failed = await screen.findByTestId('passkey-send-review-error');
        // One message with one instruction, and nothing of a payment that could not be prepared.
        expect(failed.textContent).toBe('This payment can no longer be sent. Nothing was sent. Please start it again.');
        await settled();
        expect(send).toHaveBeenCalledTimes(2);

        // Try again is the person's own choice and shows a new review.
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        await screen.findByTestId('passkey-send-review');
        expect(send).toHaveBeenCalledTimes(3);
      },
    );

    it('shows why the payment cannot be prepared again when its input was spent elsewhere', async () => {
      const send = jest
        .fn<ReturnType<SendPayment>, Parameters<SendPayment>>()
        .mockImplementationOnce(async (_input, confirm) => {
          await confirm(REVIEW);
          throw coded('PrepareExpired', 410);
        })
        .mockRejectedValueOnce(coded('InsufficientFunds'));
      await renderSend(send);
      enterAmount(ADDR, '15000');
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByTestId('passkey-send-review');
      confirmReview();
      expect(await screen.findByTestId('passkey-send-review-error')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();
      expect(send).toHaveBeenCalledTimes(2);
    });

    it('never prepares again while the outcome of the submit is unknown, only after the answer that it was not sent', async () => {
      const unknown = submitError('submit-unknown');
      const notSent = Object.assign(submitError('submit-refused'), { cause: coded('PrepareExpired', 410) });
      const resubmit: Resubmit = jest.fn().mockRejectedValueOnce(unknown).mockRejectedValueOnce(notSent);
      const { send } = await startRuns([{ review: REVIEW, end: unknown }, { review: REVIEW }], '15000', resubmit);
      confirmReview();
      await screen.findByTestId('passkey-send-confirmed-error');
      expect(send).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(resubmit).toHaveBeenCalledTimes(1));
      await screen.findByTestId('passkey-send-confirmed-error');
      expect(send).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await screen.findByTestId('passkey-send-prepared-again');
      expect(send).toHaveBeenCalledTimes(2);
    });

    it('is sent however long the review stood open, whatever time the device shows', async () => {
      const now = Date.now();
      const clock = jest.spyOn(Date, 'now');
      try {
        for (const hours of [30, -30]) {
          clock.mockReturnValue(now);
          const { send, view } = await startRuns([{ review: REVIEW }]);
          clock.mockReturnValue(now + hours * 60 * 60 * 1000);
          await settled();
          expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
          confirmReview();
          expect(await screen.findByTestId('passkey-send-done')).toBeInTheDocument();
          expect(send).toHaveBeenCalledTimes(1);
          view.unmount();
        }
      } finally {
        clock.mockRestore();
      }
    });

    it('does not hold up a new payment: a left review is over at once and the page can prepare anew', async () => {
      const first = await startRuns([{ review: REVIEW }]);
      first.view.unmount();
      await settled();
      expect(first.confirmed).toEqual([]);
      const second = await startRuns([{ review: REVIEW }]);
      confirmReview();
      expect(await screen.findByTestId('passkey-send-done')).toBeInTheDocument();
      expect(second.confirmed).toEqual([REVIEW]);
    });
  });

  it('shows no reason line for a refused submit whose code has no text of its own', async () => {
    const refused = Object.assign(submitError('submit-refused'), { cause: coded('TransactionInvalid', 400) });
    const { notice } = await failAfterConfirm(refused, jest.fn());
    expect(notice).toHaveTextContent('The payment was refused.');
    expect(notice).not.toHaveTextContent('TransactionInvalid');
    expect(notice).not.toHaveTextContent('Something went wrong');
  });

  it('offers no Try again for a refusal outside the catalog, or one wallet-api calls final', async () => {
    const generic = await failAfterConfirm(submitError('submit-refused'), jest.fn());
    expect(generic.notice).toHaveTextContent('The payment was refused.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    generic.view.unmount();

    const final = await failAfterConfirm(
      submitError('submit-refused', { userMessage: 'The Bitcoin network refused this payment.', retryable: false }),
      jest.fn(),
    );
    expect(final.notice).toHaveTextContent('The Bitcoin network refused this payment.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('hands the send-everything payment to the resubmit as it was confirmed', async () => {
    const failure = submitError('submit-unknown');
    const resubmit: Resubmit = jest.fn(async () => ({ txid: 'c'.repeat(64) }));
    const { send } = await failAfterConfirm(failure, resubmit, true);
    expect(send).toHaveBeenCalledWith({ ...INPUT, amount: 'max' }, expect.any(Function));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Payment sent');
    expect(resubmit).toHaveBeenCalledWith(failure, { ...INPUT, amount: 'max' }, REVIEW);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('offers no Try again for a failure without a kept payment or without a resubmit', async () => {
    const plain = await failAfterConfirm(coded('BroadcastFailed', 502), jest.fn());
    expect(plain.notice).toHaveTextContent('The payment was not sent. Please start it again.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    plain.view.unmount();

    const without = await failAfterConfirm(submitError('submit-unknown'));
    expect(without.notice).toHaveTextContent('The payment may have been sent.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('keeps the payment when the resubmit fails on this device, so Try again submits the same one', async () => {
    const failure = submitError('submit-unknown');
    const resubmit: Resubmit = jest
      .fn()
      .mockRejectedValueOnce(new Error('Open your DFX Web Wallet first.'))
      .mockResolvedValueOnce({ txid: 'c'.repeat(64) });
    const { send } = await failAfterConfirm(failure, resubmit);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(screen.getByTestId('passkey-send-confirmed-error')).toHaveTextContent('Open your DFX Web Wallet first.'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Payment sent');
    expect(resubmit).toHaveBeenCalledTimes(2);
    expect(resubmit).toHaveBeenLastCalledWith(failure, INPUT, REVIEW);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('leaves the page with Back while the payment may have been sent, and never shows the filled form', async () => {
    const onLeave = jest.fn();
    const { send } = await failAfterConfirm(submitError('submit-unknown'), jest.fn(), false, onLeave);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('shows the kept payment with Try again when the page opens again, and Back of its header leaves it', async () => {
    const failure = submitError('submit-unknown');
    const resubmit: Resubmit = jest.fn(async () => ({ txid: 'c'.repeat(64) }));
    const onBack = jest.fn();
    const failed = {
      status: 'failed',
      input: INPUT,
      review: REVIEW,
      error: 'The payment may have been sent.',
    } as const;
    const panel = (progress: SendProgress) => (
      <PasskeyWalletPage title="Send" onBack={onBack}>
        <PasskeySendPanel
          loadFees={async () => FEES}
          send={jest.fn()}
          resubmit={resubmit}
          onDone={jest.fn()}
          onLeave={onBack}
          progress={progress}
        />
      </PasskeyWalletPage>
    );
    const { rerender } = render(panel({ ...failed, failure }));
    const backs = screen.getAllByRole('button', { name: 'Back' });
    for (const back of backs) fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(backs.length);
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();

    // The page mounted during the attempt takes the kept payment from the progress as well.
    rerender(panel({ status: 'submitting', input: INPUT, review: REVIEW }));
    rerender(panel({ ...failed, failure }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Payment sent');
    expect(resubmit).toHaveBeenCalledWith(failure, INPUT, REVIEW);
  });

  // The page opened after the first attempt submits it itself, so the desk's report of that end is no failure to show.
  it('prepares the kept payment again when Try again on a page opened later learns that it was never sent', async () => {
    const attempt = deferred<SendResult>();
    const prepared = deferred<void>();
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (_input, confirm) => {
      await prepared.promise;
      if (!(await confirm(REVIEW))) throw coded('send-cancelled');
      return { txid: 'c'.repeat(64) };
    });
    const failed = {
      status: 'failed',
      input: INPUT,
      review: REVIEW,
      error: 'The payment may have been sent.',
    } as const;
    const panel = (progress: SendProgress) => (
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        resubmit={() => attempt.promise}
        onDone={jest.fn()}
        progress={progress}
      />
    );
    const { rerender } = render(panel({ ...failed, failure: submitError('submit-unknown') }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    rerender(panel({ status: 'submitting', input: INPUT, review: REVIEW }));
    await act(async () =>
      attempt.reject(Object.assign(submitError('submit-refused'), { cause: coded('PrepareExpired', 410) })),
    );
    rerender(panel({ ...failed, ended: true }));
    await act(async () => undefined);
    expect(screen.queryByTestId('passkey-send-confirmed-error')).not.toBeInTheDocument();

    await act(async () => prepared.resolve());
    expect(await screen.findByTestId('passkey-send-prepared-again')).toBeInTheDocument();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps only a payment with an unknown outcome beyond the page', () => {
    const unknown = submitError('submit-unknown');
    const refused = submitError('submit-refused');
    expect(keptFailure(unknown)).toEqual({ failure: unknown });
    expect(keptFailure(new Error('offline'), unknown)).toEqual({ failure: unknown });
    expect(keptFailure(refused, unknown)).toEqual({});
    expect(keptFailure(new Error('offline'))).toEqual({});
    const failed = { status: 'failed', input: INPUT, review: REVIEW, error: '' } as const;
    expect(keepsPayment({ ...failed, failure: unknown })).toBe(true);
    expect(keepsPayment(failed)).toBe(false);
    expect(keepsPayment({ status: 'submitting', input: INPUT, review: REVIEW })).toBe(false);
    expect(keepsPayment(undefined)).toBe(false);
  });

  it("shows wallet-api's sentence of the last attempt when the outcome stays unknown", async () => {
    const busy = 'The service is busy. Please try again in a few seconds.';
    const { notice } = await failAfterConfirm(
      submitError('submit-unknown', { userMessage: busy, retryable: true }),
      jest.fn(),
    );
    expect(notice).toHaveTextContent(busy);
    expect(notice).not.toHaveTextContent('The payment may have been sent.');
    expect(notice).toHaveTextContent('Try again submits this same payment again.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('ignores a resubmit that settles after the panel unmounted', async () => {
    const success = deferred<SendResult>();
    const failure = deferred<SendResult>();
    const resubmit: Resubmit = jest.fn().mockReturnValueOnce(success.promise).mockReturnValueOnce(failure.promise);

    const first = await failAfterConfirm(submitError('submit-unknown'), resubmit);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    first.view.unmount();
    await act(async () => success.resolve({ txid: 'late' }));

    const second = await failAfterConfirm(submitError('submit-unknown'), resubmit);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    second.view.unmount();
    await act(async () => failure.reject(new Error('late')));
    expect(resubmit).toHaveBeenCalledTimes(2);
  });
});
