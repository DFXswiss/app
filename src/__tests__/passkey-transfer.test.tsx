const mockCopy = jest.fn();
let mockIsCopying = false;

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../hooks/clipboard.hook', () => ({
  useClipboard: () => ({ copy: mockCopy, isCopying: mockIsCopying }),
}));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
}));
jest.mock('react-qr-code', () => ({
  __esModule: true,
  default: ({ value, fgColor, bgColor }: { value: string; fgColor?: string; bgColor?: string }) => (
    <svg data-testid="qr" data-fg={fgColor} data-bg={bgColor}>
      {value}
    </svg>
  ),
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { KeyRing } from '@dfx.swiss/wallet';
import { LayoutContextProvider } from '../contexts/layout.context';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import {
  PASSKEY_ACTION_TILE_WIDTH,
  PasskeyReceivePanel,
  PasskeySendPanel,
  SEND_AMOUNT_FONT_SIZE,
  SEND_MAX_HOLD_MS,
  bindReceiveMain,
  bindSendStageFrame,
  clearReceiveMainFrame,
  clearSendStageFrame,
  receiveAddress,
  receiveMainStyle,
  sendStageMinHeight,
  type SendFees,
  type SendInput,
  type SendPayment,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';

const FEES: SendFees = { rates: { fast: 9, normal: 4, slow: 1 } };
const INPUT: SendInput = { destination: 'bcrt1qdest', amount: '15000', feeRate: 'normal' };
const REVIEW: SendReview = { destination: 'bcrt1qdest', amount: 15000, fee: 141, feeRate: 4, change: 84859 };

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
  onDone: (() => void) | null = jest.fn(),
  addressBook?: Parameters<typeof PasskeySendPanel>[0]['addressBook'],
  extra?: Pick<Parameters<typeof PasskeySendPanel>[0], 'onSell' | 'sellDisabled'>,
) {
  const view = render(
    <PasskeySendPanel
      loadFees={loadFees}
      send={send}
      onDone={onDone ?? undefined}
      addressBook={addressBook}
      {...extra}
    />,
  );
  await act(async () => undefined);
  return { ...view, onDone };
}

function enterAmount(destination: string, amount: string): void {
  fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
  const dialog = screen.getByRole('dialog', { name: 'Enter recipient' });
  fireEvent.change(within(dialog).getByLabelText('Address or payment request'), { target: { value: destination } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
  fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: amount } });
}

describe('receiveAddress', () => {
  it('derives each family from the ring and caps the Bitcoin receive index', () => {
    const keys = {
      evm: () => ({ address: '0xevm' }),
      sparkIdentity: () => ({ address: 'spark1x' }),
      bitcoinAddress: (_account: number, index: number) => ({ address: `bcrt1q${index}` }),
    } as unknown as KeyRing;
    expect(receiveAddress(keys, 'evm')).toBe('0xevm');
    expect(receiveAddress(keys, 'spark')).toBe('spark1x');
    expect(receiveAddress(keys, 'bitcoin')).toBe('bcrt1q0');
    expect(receiveAddress(keys, 'bitcoin', 4)).toBe('bcrt1q4');
    expect(receiveAddress(keys, 'bitcoin', 50)).toBe('bcrt1q49');
  });
});

describe('PasskeyReceivePanel', () => {
  const previousShare = Object.getOwnPropertyDescriptor(navigator, 'share');

  afterEach(() => {
    mockCopy.mockClear();
    mockIsCopying = false;
    if (previousShare) Object.defineProperty(navigator, 'share', previousShare);
    else Reflect.deleteProperty(navigator, 'share');
  });

  it('opens the only family immediately, groups the full address and lets the user copy it', () => {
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
    expect(bank.querySelector('path')).toHaveAttribute(
      'd',
      'M3 10l9-6 9 6M5 10v8M19 10v8M9 10v8M15 10v8M3 20h18',
    );
    fireEvent.click(copy);
    expect(mockCopy).toHaveBeenCalledWith(address);
    fireEvent.click(bank);
    expect(onBuy).toHaveBeenCalledTimes(1);
    mockIsCopying = true;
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
    expect(screen.getByRole('button', { name: 'Bank purchase' })).toBeDisabled();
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

  it('renders an empty derived address without inventing address groups', () => {
    render(
      <PasskeyReceivePanel
        families={['bitcoin']}
        bitcoinLabel="Bitcoin"
        readReceive={() => ''}
        onReceiveError={jest.fn()}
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
    const readReceive = jest.fn((family: string) => {
      if (family === 'spark') throw new Error('No spark');
      return `${family}-address`;
    });
    render(
      <PasskeyReceivePanel
        families={['evm', 'spark']}
        bitcoinLabel="Bitcoin"
        readReceive={readReceive}
        onReceiveError={onReceiveError}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'evm-address');
    expect(onReceiveError).toHaveBeenLastCalledWith(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
    expect(readReceive).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Spark' }));
    expect(onReceiveError).toHaveBeenLastCalledWith('No spark');
    expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
  });

  it('keeps the active family among several families, then clears it when removed', () => {
    const props = {
      bitcoinLabel: 'Bitcoin',
      readReceive: (family: string) => `${family}-address`,
      onReceiveError: jest.fn(),
    };
    const view = render(<PasskeyReceivePanel {...props} families={['evm']} />);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'evm-address');

    view.rerender(<PasskeyReceivePanel {...props} families={['evm', 'bitcoin']} />);

    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'evm-address');
    expect(screen.getByTestId('passkey-receive-qr')).toBeInTheDocument();

    view.rerender(<PasskeyReceivePanel {...props} families={['bitcoin', 'spark']} />);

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

function setStageHeights(
  element: HTMLElement,
  client: () => number,
  scroll: () => number,
): void {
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
      setStageHeights(scroll, () => 844, () => 844);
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
      setStageHeights(scroll, () => 844, () => 844);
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
      setStageHeights(scroll, () => 390, () => 390);
      expect(sendStageMinHeight(scroll, stage)).toBe('338px');
      setStageHeights(scroll, () => 719, () => 719);
      expect(sendStageMinHeight(scroll, stage)).toBe('667px');
      setStageHeights(scroll, () => 720, () => 720);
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
      setStageHeights(scroll, () => 320, () => 320);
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
    setStageHeights(scroll, () => 844, () => 900);
    setStageHeights(stage, () => 792, () => 400);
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

  it('scrolls a taller phone stage inside the host and cancels only the trailing overflow', () => {
    const previous = global.ResizeObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    const restore = setReceivePhone(true);
    const scroll = document.createElement('div');
    const stage = document.createElement('div');
    const chrome = 36;
    const client = 480;
    placeReceive(scroll, 0, 0, 390, client);
    placeReceive(stage, 0, 52, 350, 200);
    setStageHeights(stage, () => 200, () => 700);
    setStageHeights(
      scroll,
      () => client,
      () => client + chrome + (stage.style.maxHeight === '' ? 272 : 0),
    );
    try {
      bindSendStageFrame(scroll, stage);
      expect(stage.style.minHeight).toBe('428px');
      expect(stage.style.maxHeight).toBe('428px');
      expect(stage.style.overflowY).toBe('auto');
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
    setStageHeights(scroll, () => 720, () => 720);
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

  it('scrolls a short wide form inside the host and withholds desktop spacers', () => {
    const previous = global.ResizeObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    const restore = setReceivePhone(false);
    const scroll = document.createElement('div');
    const stage = document.createElement('div');
    const chrome = 36;
    const client = 390;
    placeReceive(scroll, 0, 0, 844, client);
    placeReceive(stage, 0, 52, 520, 200);
    setStageHeights(stage, () => 200, () => 700);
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
      expect(stage.style.overflowY).toBe('auto');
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
    setStageHeights(stage, () => 400, () => 400);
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
    setStageHeights(scroll, () => client, () => client);
    setStageHeights(stage, () => 100, () => 100);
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
    setStageHeights(scroll, () => 700, () => 756);
    setStageHeights(stage, () => 100, () => 100);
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
    setStageHeights(scroll, () => 844, () => 900);
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.dataset.testid === 'passkey-send-amount') return receiveBox(20, 52, 350, 400);
      return receiveBox(0, 0, 390, 844);
    };
    let unmount: (() => void) | undefined;
    try {
      ({ unmount } = render(
        <LayoutContextProvider
          modalRootRef={{ current: null }}
          scrollRef={{ current: scroll }}
          rootRef={{ current: null }}
        >
          <PasskeySendPanel loadFees={async () => FEES} send={jest.fn()} />
        </LayoutContextProvider>,
      ));
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      const dialog = screen.getByRole('dialog', { name: 'Enter recipient' });
      fireEvent.change(within(dialog).getByLabelText('Address or payment request'), {
        target: { value: 'bcrt1qdest' },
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

describe('PasskeySendPanel', () => {
  it('opens the camera entry and uses an accessible manual-recipient sheet', async () => {
    await renderSend(jest.fn());
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(
      expect.arrayContaining(['Paste', 'Enter']),
    );
    expect(screen.queryByText('Address book')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    const dialog = screen.getByRole('dialog', { name: 'Enter recipient' });
    expect(within(dialog).getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    const reopened = screen.getByRole('dialog', { name: 'Enter recipient' });
    fireEvent.change(within(reopened).getByLabelText('Address or payment request'), {
      target: { value: 'bcrt1qdest' },
    });
    fireEvent.click(within(reopened).getByRole('button', { name: 'Continue' }));
    const amount = screen.getByLabelText('Amount (sats)');
    expect(amount).toHaveFocus();
    expect(amount.parentElement).toHaveClass(
      'inline-flex',
      'items-baseline',
      'justify-center',
      'gap-2',
      'max-w-full',
    );
    expect(amount.parentElement).not.toHaveClass('[container-type:inline-size]');
    expect(amount.parentElement?.parentElement).toHaveClass(
      'w-full',
      '[container-type:inline-size]',
      'group-data-[send-desk]:min-h-[218px]',
      'max-sm:grid-rows-[minmax(0,1fr)_auto_minmax(0,2fr)]',
    );
    expect(amount.parentElement?.parentElement).not.toHaveClass('sm:min-h-[218px]');
    expect(amount.parentElement?.parentElement).not.toHaveClass(
      'max-sm:grid-rows-[minmax(0,1fr)_auto_auto_minmax(0,2fr)]',
    );
    expect(amount).not.toHaveAttribute('aria-describedby');
    expect(amount).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('button', { name: 'Send everything' }).parentElement).toHaveClass(
      'group-data-[send-desk]:mt-[53px]',
    );
    expect(screen.getByRole('button', { name: 'Send everything' }).parentElement).not.toHaveClass('sm:mt-[53px]');
    expect(amount).toHaveClass(
      'min-w-[1ch]',
      'max-w-full',
      '[field-sizing:content]',
      'focus-visible:outline',
      'focus-visible:outline-2',
      'focus-visible:outline-offset-4',
      'focus-visible:outline-dfxBlue-800',
    );
    expect(amount).not.toHaveClass('flex-1');
    expect(amount).toHaveAttribute('size', '1');
    expect(amount.nextElementSibling).toHaveTextContent('sats');
    expect(amount.nextElementSibling).toHaveClass('text-xl');
    expect(amount).toHaveStyle({
      '--chars': '1',
      fontSize: SEND_AMOUNT_FONT_SIZE,
    });
    fireEvent.change(amount, { target: { value: '20999999.99999999' } });
    expect(amount).toHaveAttribute('size', '17');
    expect(amount).toHaveStyle({
      '--chars': '17',
      fontSize: 'clamp(20px, min(14.5cqw, calc((100cqw - 52px) / (var(--chars) * 0.62))), 60px)',
    });
  });

  it('returns focus to Enter after the manual sheet closes even when the address field was focused', async () => {
    await renderSend(jest.fn());
    const enter = screen.getByRole('button', { name: 'Enter' });
    fireEvent.click(enter);
    const dialog = screen.getByRole('dialog', { name: 'Enter recipient' });
    const field = within(dialog).getByLabelText('Address or payment request');
    field.focus();
    expect(field).toHaveFocus();
    expect(dialog.parentElement?.parentElement).toHaveClass(
      '[@media(max-height:440px)]:overflow-y-auto',
      '[@media(max-height:440px)]:[&_[role=dialog]]:max-h-full',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(enter).toHaveFocus();
  });

  it('rejects fractional sats before continuing', async () => {
    await renderSend(jest.fn());
    enterAmount('bcrt1qdest', '1.5');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('disables send-max and clears its active hold while wallet-api prepares the payment', async () => {
    const pending = deferred<void>();
    const send: SendPayment = async (_input, confirm) => {
      await pending.promise;
      await confirm(REVIEW);
      return new Promise<{ txid: string }>(() => undefined);
    };
    jest.useFakeTimers();
    try {
      await renderSend(send);
      enterAmount('bcrt1qdest', '15000');
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      expect(jest.getTimerCount()).toBe(1);
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(screen.getByRole('button', { name: 'Preparing the payment…' })).toBeDisabled();
      const hold = screen.getByRole('button', { name: 'Send everything' });
      expect(hold).toBeDisabled();
      expect(hold).toHaveClass('disabled:bg-dfxGray-300', 'disabled:text-dfxGray-700');
      expect(jest.getTimerCount()).toBe(0);
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      expect(screen.getByLabelText('Amount (sats)')).toHaveValue('15000');
      await act(async () => pending.resolve());
      expect(screen.getByTestId('passkey-send-review')).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('activates send-max only after 1200 ms, supports keyboard holding and toggles off', async () => {
    jest.useFakeTimers();
    try {
      await renderSend(jest.fn());
      enterAmount('bcrt1qdest', '15000');
      const hold = screen.getByRole('button', { name: 'Send everything' });

      fireEvent.pointerDown(hold);
      fireEvent.pointerDown(hold);
      act(() => jest.advanceTimersByTime(500));
      fireEvent.pointerUp(hold);
      fireEvent.pointerLeave(hold);
      fireEvent.pointerCancel(hold);
      fireEvent.click(hold);
      expect(screen.getByLabelText('Amount (sats)')).toHaveValue('15000');

      expect(fireEvent.contextMenu(hold)).toBe(false);
      fireEvent.keyDown(hold, { key: 'Enter', repeat: true });
      fireEvent.keyUp(hold, { key: 'Escape' });
      fireEvent.keyDown(hold, { key: ' ', repeat: false });
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.keyUp(hold, { key: ' ' });
      fireEvent.click(screen.getByRole('button', { name: 'Everything spendable' }));
      expect(screen.getByRole('button', { name: 'Everything spendable' })).toBeInTheDocument();
      expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('readonly');
      expect(screen.getByLabelText('Amount (sats)')).not.toBeDisabled();

      fireEvent.keyDown(screen.getByRole('button', { name: 'Everything spendable' }), {
        key: 'Enter',
        repeat: false,
      });
      expect(screen.getByLabelText('Amount (sats)')).toBeEnabled();
      expect(screen.getByLabelText('Amount (sats)')).not.toHaveAttribute('readonly');

      fireEvent.keyDown(screen.getByRole('button', { name: 'Send everything' }), { key: 'Enter', repeat: false });
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.keyUp(screen.getByRole('button', { name: 'Everything spendable' }), { key: 'Enter' });
      expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('readonly');
      expect(screen.getByLabelText('Amount (sats)')).not.toBeDisabled();
      expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('placeholder', 'Everything spendable');

      fireEvent.pointerDown(screen.getByRole('button', { name: 'Everything spendable' }));
      expect(screen.getByLabelText('Amount (sats)')).toBeEnabled();

      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.pointerUp(screen.getByRole('button', { name: 'Everything spendable' }));
      expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('readonly');
      expect(screen.getByLabelText('Amount (sats)')).not.toBeDisabled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('cancels the keyboard hold when the send-max button loses focus', async () => {
    jest.useFakeTimers();
    try {
      await renderSend(jest.fn());
      enterAmount('bcrt1qdest', '15000');
      const hold = screen.getByRole('button', { name: 'Send everything' });
      const amount = screen.getByLabelText('Amount (sats)');

      fireEvent.keyDown(hold, { key: ' ', repeat: false });
      act(() => jest.advanceTimersByTime(500));
      fireEvent.blur(hold);
      fireEvent.keyUp(amount, { key: ' ' });
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));

      expect(screen.getByRole('button', { name: 'Send everything' })).not.toHaveClass('is-done');
      expect(amount).toHaveValue('15000');
      expect(amount).not.toHaveAttribute('readonly');
    } finally {
      jest.useRealTimers();
    }
  });

  it('clears an active hold timer when the amount screen unmounts', async () => {
    jest.useFakeTimers();
    try {
      const view = await renderSend(jest.fn());
      enterAmount('bcrt1qdest', '15000');
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      expect(jest.getTimerCount()).toBe(1);
      view.unmount();
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('centers compact camera tiles and adds the address book only when a source is supplied', async () => {
    const withoutAddressBook = await renderSend(jest.fn());
    const paste = screen.getByRole('button', { name: 'Paste' });
    const stage = screen.getByTestId('passkey-send-camera').firstElementChild;
    expect(stage).toHaveClass('overflow-y-auto', '[container-type:size]');
    expect(paste.parentElement).toHaveClass(
      'justify-center',
      'px-4',
      'gap-2',
      'pb-4',
      '[container-type:inline-size]',
      '[@container(max-height:440px)]:!mt-0',
    );
    expect(paste.parentElement).not.toHaveClass('grid-cols-2');
    expect(paste.parentElement).not.toHaveClass('grid-flow-col');
    expect(paste.parentElement).not.toHaveClass('auto-cols-fr');
    expect(paste).toHaveStyle({ width: PASSKEY_ACTION_TILE_WIDTH, maxWidth: '100%' });
    expect(screen.getByRole('button', { name: 'Enter' })).toHaveStyle({
      width: PASSKEY_ACTION_TILE_WIDTH,
      maxWidth: '100%',
    });
    expect(paste.querySelector('svg')).toHaveClass('h-6', 'w-6', 'block');
    expect(screen.queryByRole('button', { name: 'Address book' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Paste',
      'Enter',
      'Bank account',
    ]);
    expect(screen.getByRole('button', { name: 'Bank account' }).querySelector('path')).toHaveAttribute(
      'd',
      'M3 10l9-6 9 6M5 10v8M19 10v8M9 10v8M15 10v8M3 20h18',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Bank account' }));
    const alert = screen.getByRole('alert');
    expect(alert.parentElement).toHaveClass('top-[22%]', '[@container(max-height:440px)]:!static');
    expect(screen.queryByTestId('passkey-send-finder')).not.toBeInTheDocument();
    withoutAddressBook.unmount();

    const booked = await renderSend(jest.fn(), undefined, null, { entries: [], save: jest.fn() });
    const withBook = screen.getByRole('button', { name: 'Paste' });
    expect(withBook.parentElement).toHaveClass('justify-center', 'px-4', 'gap-2', 'pb-4');
    expect(withBook.parentElement).not.toHaveClass('grid-cols-3');
    expect(screen.getByRole('button', { name: 'Address book' })).toHaveStyle({
      width: PASSKEY_ACTION_TILE_WIDTH,
      maxWidth: '100%',
    });
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Paste',
      'Enter',
      'Address book',
      'Bank account',
    ]);
    booked.unmount();
    const onSell = jest.fn();
    const selling = await renderSend(jest.fn(), undefined, null, undefined, { onSell, sellDisabled: true });
    expect(screen.getByRole('button', { name: 'Bank account' })).toBeDisabled();
    selling.unmount();
    await renderSend(jest.fn(), undefined, null, undefined, { onSell });
    fireEvent.click(screen.getByRole('button', { name: 'Bank account' }));
    expect(onSell).toHaveBeenCalledTimes(1);
  });

  it('selects an address-book entry and saves the sent recipient through the supplied source', async () => {
    const save = jest.fn();
    const address = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080';
    await renderSend(
      async (_input, confirm) => {
        await confirm({ ...REVIEW, destination: address });
        return { txid: 'book-tx' };
      },
      undefined,
      null,
      { entries: [{ name: 'Anna', address }], save },
    );
    const addressBookButton = screen.getByRole('button', { name: 'Address book' });
    fireEvent.click(addressBookButton);
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Address book' })).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Address book' })).not.toBeInTheDocument();
    expect(addressBookButton).toHaveFocus();
    fireEvent.click(addressBookButton);
    const dialog = screen.getByRole('dialog', { name: 'Address book' });
    fireEvent.click(within(dialog).getByRole('button', { name: /Anna/ }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveFocus();
    expect(within(screen.getByTestId('passkey-send-amount')).getByText('Anna')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('button', { name: 'Save address to address book' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save address to address book' }));
    expect(save).toHaveBeenCalledWith(address);
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Done' }))).not.toThrow();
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
    enterAmount('  bcrt1qdest  ', '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    expect(screen.getByRole('heading', { level: 2, name: 'Check the payment' })).toHaveFocus();
    expect(send).toHaveBeenNthCalledWith(
      1,
      { destination: 'bcrt1qdest', amount: '15000', feeRate: 'normal' },
      expect.any(Function),
    );
    expect(screen.getByTestId('passkey-send-review')).toHaveTextContent('0.00015 BTC');
    fireEvent.click(screen.getByRole('button', { name: /Normal/ }));
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Fast/ }));
    if (!staleConfirm) throw new Error('Missing first confirmation callback');
    await expect(staleConfirm(REVIEW)).resolves.toBe(false);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.getByRole('group', { name: 'Speed' })).toBeDisabled();
    await act(async () => secondPrepare.resolve());
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenNthCalledWith(
      2,
      { destination: 'bcrt1qdest', amount: '15000', feeRate: 'fast' },
      expect.any(Function),
    );
    expect(decisions[0]).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(decisions[1]).toBe(true));
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    await act(async () => finished.resolve({ txid: 'abc123' }));
    expect(screen.getByRole('status')).toHaveTextContent('Sent');
    expect(screen.getByRole('heading', { level: 2, name: 'Sent' })).toHaveFocus();
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('abc123');
  });

  it('restores a confirmed payment while it submits and after it succeeds or fails', async () => {
    const fastInput: SendInput = { ...INPUT, feeRate: 'fast' };
    const pending = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'submitting', input: fastInput, review: REVIEW }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    expect(screen.getByTestId('passkey-send-review')).toHaveTextContent(REVIEW.destination);
    expect(screen.getByRole('button', { name: /Fast/ })).toHaveAttribute('aria-pressed', 'true');
    pending.unmount();

    const done = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'done', input: INPUT, review: REVIEW, result: { txid: 'restored-tx' } }}
      />,
    );
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('restored-tx');
    done.unmount();

    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'failed', input: INPUT, review: REVIEW, error: 'Broadcast failed' }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Broadcast failed');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Enter a smaller amount.');
    expect(screen.getByText(REVIEW.destination)).toBeInTheDocument();
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue(String(REVIEW.amount));
  });

  it('retries a restored failed send-everything payment with max', async () => {
    const send = jest.fn(() => new Promise<never>(() => undefined));
    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        progress={{
          status: 'failed',
          input: { ...INPUT, amount: 'max', feeRate: 'slow' },
          review: REVIEW,
          error: 'Broadcast failed',
        }}
      />,
    );
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('');
    expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('readonly');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(send).toHaveBeenCalledWith(
      { destination: INPUT.destination, amount: 'max', feeRate: 'slow' },
      expect.any(Function),
    );
  });

  it('updates the mounted submitting panel when the payment succeeds', async () => {
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();

    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'done', input: INPUT, review: REVIEW, result: { txid: 'completed-tx' } }}
      />,
    );

    expect(await screen.findByRole('status')).toHaveTextContent('Sent');
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('completed-tx');
  });

  it('updates the mounted submitting send-everything panel when the payment succeeds', async () => {
    const maxInput: SendInput = { ...INPUT, amount: 'max', feeRate: 'fast' };
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );

    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'done', input: maxInput, review: REVIEW, result: { txid: 'completed-max-tx' } }}
      />,
    );

    expect(await screen.findByRole('status')).toHaveTextContent('Sent');
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('completed-max-tx');
  });

  it('restores send-everything and its fee when the mounted payment fails, then retries both', async () => {
    const maxInput: SendInput = { ...INPUT, amount: 'max', feeRate: 'fast' };
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>((_input, confirm) => {
      void confirm({ ...REVIEW, feeRate: FEES.rates.fast });
      return new Promise<never>(() => undefined);
    });
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );

    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        progress={{ status: 'failed', input: maxInput, review: REVIEW, error: 'Broadcast failed' }}
      />,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Broadcast failed');
    expect(screen.getByRole('button', { name: 'Everything spendable' })).toBeInTheDocument();
    expect(screen.getByLabelText('Amount (sats)')).toHaveAttribute('readonly');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(send).toHaveBeenCalledWith(maxInput, expect.any(Function));
    expect(await screen.findByTestId('passkey-send-review')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fast/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('updates the mounted submitting panel when the payment fails without replacing later input', async () => {
    const failedProgress = { status: 'failed' as const, input: INPUT, review: REVIEW, error: 'Broadcast failed' };
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();

    view.rerender(<PasskeySendPanel loadFees={async () => FEES} send={jest.fn()} progress={failedProgress} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Broadcast failed');
    const amount = screen.getByLabelText('Amount (sats)');
    expect(amount).toHaveValue(INPUT.amount);
    fireEvent.change(amount, { target: { value: '42' } });
    view.rerender(<PasskeySendPanel loadFees={async () => FEES} send={jest.fn()} progress={{ ...failedProgress }} />);
    expect(amount).toHaveValue('42');
  });

  it('shows the complete verified destination on the review screen', async () => {
    const destination = 'bcrt1qstart-review-middle-marker-that-must-stay-visible-end';
    const send: SendPayment = async (_input, confirm) => {
      void confirm({ ...REVIEW, destination });
      return new Promise<{ txid: string }>(() => undefined);
    };
    await renderSend(send);
    enterAmount(destination, '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const shownDestination = await screen.findByText(destination);
    expect(shownDestination).toHaveClass('break-all', 'font-mono');
    expect(shownDestination).toHaveTextContent('review-middle-marker');
  });

  it('keeps send-max when a fee change re-prepares the payment', async () => {
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (_input, confirm) => {
      const accepted = await confirm(REVIEW);
      if (!accepted) throw new Error('superseded');
      return new Promise<{ txid: string }>(() => undefined);
    });
    await renderSend(send);
    enterAmount('bcrt1qdest', '15000');
    jest.useFakeTimers();
    try {
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.pointerUp(screen.getByRole('button', { name: 'Everything spendable' }));
    } finally {
      jest.useRealTimers();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    expect(send).toHaveBeenNthCalledWith(
      1,
      { destination: 'bcrt1qdest', amount: 'max', feeRate: 'normal' },
      expect.any(Function),
    );

    fireEvent.click(screen.getByRole('button', { name: /Fast/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenNthCalledWith(
      2,
      { destination: 'bcrt1qdest', amount: 'max', feeRate: 'fast' },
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
    enterAmount('bcrt1qdest', '100');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveFocus();
    await act(async () => release({ txid: 'late' }));
    expect(screen.queryByTestId('passkey-send-done')).not.toBeInTheDocument();
  });

  it('returns focus to the readonly send-max amount after cancellation and preparation failure', async () => {
    const waiting: SendPayment = async (_input, confirm) => {
      await confirm(REVIEW);
      return new Promise<{ txid: string }>(() => undefined);
    };
    const first = await renderSend(waiting);
    enterAmount('bcrt1qdest', '15000');
    jest.useFakeTimers();
    try {
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.pointerUp(screen.getByRole('button', { name: 'Everything spendable' }));
    } finally {
      jest.useRealTimers();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const cancelledAmount = screen.getByLabelText('Amount (sats)');
    expect(cancelledAmount).toHaveFocus();
    expect(cancelledAmount).toHaveAttribute('readonly');
    expect(cancelledAmount).not.toBeDisabled();
    first.unmount();

    await renderSend(async () => {
      throw new Error('Insufficient funds');
    });
    enterAmount('bcrt1qdest', '15000');
    jest.useFakeTimers();
    try {
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Send everything' }));
      act(() => jest.advanceTimersByTime(SEND_MAX_HOLD_MS));
      fireEvent.pointerUp(screen.getByRole('button', { name: 'Everything spendable' }));
    } finally {
      jest.useRealTimers();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const failedAlert = await screen.findByRole('alert');
    expect(failedAlert).toHaveTextContent('Insufficient funds');
    expect(failedAlert).toHaveTextContent('Enter a smaller amount.');
    expect(failedAlert.querySelector('strong')).toHaveTextContent('Insufficient funds');
    expect(failedAlert.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    const failedAmount = screen.getByLabelText('Amount (sats)');
    expect(failedAmount).toHaveFocus();
    expect(failedAmount).toHaveAttribute('readonly');
    expect(failedAmount).not.toBeDisabled();
    expect(failedAmount).toHaveAttribute('aria-invalid', 'true');
    expect(failedAmount).toHaveAttribute('aria-describedby', failedAlert.id);
    expect(failedAlert.id).not.toBe('');
    expect(failedAlert).toHaveClass('max-sm:row-start-3', 'break-words');
    expect(failedAlert).not.toHaveClass('overflow-y-auto');
    expect(failedAlert).not.toHaveClass('max-sm:overflow-y-auto');
    expect(failedAlert).not.toHaveClass('max-sm:max-h-full');
    expect(failedAlert.parentElement).toHaveClass('max-sm:grid-rows-[minmax(0,1fr)_auto_auto_minmax(0,2fr)]');
    expect(failedAmount.parentElement?.nextElementSibling).toBe(failedAlert);
  });

  it.each([
    { code: 'InsufficientFunds', message: 'Insufficient funds', title: 'Insufficient funds' },
    { code: 'AmountBelowDust', message: 'AmountBelowDust', title: undefined },
  ])('shows wallet-api $code and fee-estimate failures on the amount screen', async ({ code, message, title }) => {
    await renderSend(async () => {
      throw new Error(code);
    }, () => Promise.reject(new Error('503')));
    enterAmount('bcrt1qdest', '100');
    expect(screen.getByText('Fee estimates are not available.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(alert.querySelector('strong')?.textContent).toBe(title);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    const amount = screen.getByLabelText('Amount (sats)');
    const feeHelp = screen.getByText('Fee estimates are not available.');
    expect(amount).toHaveFocus();
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(amount).toHaveAttribute('aria-describedby', `${alert.id} ${feeHelp.id}`);
    expect(alert.id).not.toBe(feeHelp.id);
    expect(feeHelp).not.toHaveAttribute('role');
  });

  it('shows an already-submitted result and calls onDone from Done', async () => {
    const onDone = jest.fn();
    await renderSend(async (_input, confirm) => {
      await confirm(REVIEW);
      return { txid: 'abc', alreadySubmitted: true };
    }, undefined, onDone);
    enterAmount('bcrt1qdest', '15000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('This payment was already submitted.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save address to address book' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('declines an open review and drops fee results on unmount', async () => {
    const accepted = deferred<boolean>();
    const fees = deferred<SendFees>();
    const send: SendPayment = async (_input, confirm) => {
      accepted.resolve(await confirm(REVIEW));
      return { txid: 'never' };
    };
    const view = await renderSend(send, () => fees.promise);
    enterAmount('bcrt1qdest', '100');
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
    enterAmount('bcrt1qdest', '15000');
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
        <PasskeySendPanel
          loadFees={async () => FEES}
          send={send}
          addressBook={{ entries: [], save: jest.fn() }}
        />
      </PasskeyWalletPage>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Send' })).toHaveFocus();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Send Bitcoin to an address' })).not.toBeInTheDocument();
    expect(document.title).toBe('Send · DFX Wallet');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);

    enterAmount(REVIEW.destination, '15000');
    expect(screen.getByRole('heading', { level: 1, name: 'Amount' })).toBeInTheDocument();
    expect(screen.getByLabelText('Amount (sats)')).toHaveFocus();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByText(REVIEW.destination)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review');
    const reviewHeading = screen.getByRole('heading', { level: 1, name: 'Check the payment' });
    expect(reviewHeading).toHaveFocus();
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.getByTestId('passkey-send-review')).not.toContainElement(reviewHeading);
    expect(screen.getByTestId('passkey-send-review')).toHaveClass('group', 'data-[send-desk]:min-h-0');
    expect(screen.getByTestId('passkey-send-review')).not.toHaveClass('sm:min-h-0');
    expect(screen.getByText('Speed').closest('fieldset')).toHaveClass('group-data-[send-desk]:mt-4');
    expect(screen.getByText('Network fee')).toBeInTheDocument();
    expect(screen.getByText('Change back to your wallet')).toBeInTheDocument();
    expect(screen.getByText(REVIEW.destination)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Sent' })).toHaveFocus();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Sent' })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-send-txid')).toHaveTextContent('kept-tx');
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-send-done')).toHaveClass('group', 'data-[send-desk]:justify-center');
    expect(screen.getByTestId('passkey-send-done').className).not.toContain('100dvh');
    expect(screen.getByRole('button', { name: 'Done' }).parentElement).toHaveClass('group-data-[send-desk]:mt-0');
    expect(screen.getByRole('button', { name: 'Done' }).parentElement).not.toHaveClass('sm:mt-0');
    expect(screen.getByRole('button', { name: 'Save address to address book' })).toBeInTheDocument();
    expect(document.title).toBe('Sent · DFX Wallet');

    view.unmount();
  });

  it('keeps the review heading and a disabled Back while a restored send is still submitting', () => {
    const onBack = jest.fn();
    const view = render(
      <PasskeyWalletPage title="Send Bitcoin to an address" busy onBack={onBack}>
        <PasskeySendPanel
          loadFees={async () => FEES}
          send={jest.fn()}
          progress={{ status: 'submitting', input: INPUT, review: REVIEW }}
        />
      </PasskeyWalletPage>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.getByTestId('passkey-send-review')).not.toContainElement(
      screen.getByRole('heading', { name: 'Check the payment' }),
    );
    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toBeDisabled();
    fireEvent.click(back);
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    expect(screen.getByText(REVIEW.destination)).toBeInTheDocument();
    expect(screen.getByText('Network fee')).toBeInTheDocument();
    expect(screen.getByText('Change back to your wallet')).toBeInTheDocument();

    view.rerender(
      <PasskeyWalletPage title="Send Bitcoin to an address" onBack={onBack}>
        <p>left the send flow</p>
      </PasskeyWalletPage>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Send Bitcoin to an address' })).toBeInTheDocument();
    expect(screen.getByText('left the send flow')).toBeInTheDocument();
  });
});
