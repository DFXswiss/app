// Asking for an amount on Receive in the glass design (passkey-receive-ask.tsx, passkey-receive-amount.tsx) and the
// payment that then comes in: On-Chain the payment link of the amount, nothing for Spark and Lightning, also while a Spark
// session runs. The codes are the real ones, read back with the sign of the network over their middle.
const mockReceive = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ locale: 'en-US', translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../components/home/wallet/passkey-spark', () => ({
  usePasskeySpark: () => ({ status: 'open', wallet: { receiving: { status: 'idle' }, receive: mockReceive } }),
  sparkStatusText: () => undefined,
  PasskeySparkBalance: () => null,
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import jsQR from 'jsqr';
import { startTransition, Suspense, use, type ReactNode } from 'react';
import { PRICES_NOT_CURRENT, type SendFiat } from '../components/home/wallet/passkey-fiat-value';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { PasskeyNetworkReceive, type NetworkSources } from '../components/home/wallet/passkey-network-receive';
import PasskeyQrMark, { type QrSign } from '../components/home/wallet/passkey-qr-mark';
import { PAYMENT_INCOMING, type IncomingRow } from '../components/home/wallet/passkey-receive-ask';
import { bitcoinPaymentLink } from '../components/home/wallet/passkey-receive-request';
import { preloadSendGlass, sendGlassCode } from '../components/home/wallet/passkey-send-views';
import { SPARK_RECEIVE_PAID } from '../components/home/wallet/passkey-spark-receive';
import { TEST_VALUE_HINT } from '../components/home/wallet/passkey-wallet-card';
import { markedCode, QrBasic } from '../components/payment/qr-code';
import { Lnurl } from '../util/lnurl';

const BITCOIN = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
// The address wallet-api names once the one above was paid.
const NEXT_BITCOIN = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const SPARK = `spark1${'p'.repeat(62)}`;
const LIGHTNING = 'satoshi@example.org';

const writeText = jest.fn();
const share = jest.fn();

// wallet-api's price of one bitcoin: 80'000 in every currency.
function fiat(marks: { testValue?: boolean; stale?: boolean } = {}): SendFiat {
  return { currency: 'CHF', load: async () => ({ value: '80000.00', ...marks }) };
}

function page(
  network: 'bitcoin' | 'lightning' | 'spark',
  patch: {
    fiat?: SendFiat;
    history?: IncomingRow[];
    complete?: boolean;
    historyComplete?: boolean;
    read?: () => string;
    receiveIndex?: number;
    // An answer of wallet-api that names no receive index.
    unnamed?: boolean;
    onDone?: () => void;
  } = {},
): ReactNode {
  const sources: NetworkSources = {
    bitcoinLabel: 'Bitcoin Onchain',
    bitcoin: {
      read: patch.read ?? (() => (patch.receiveIndex ? NEXT_BITCOIN : BITCOIN)),
      receiveIndex: patch.receiveIndex ?? 0,
      reading: false,
      history: patch.history,
      complete: patch.complete,
      historyComplete: patch.historyComplete,
      historyIndex: patch.history && !patch.unnamed ? (patch.receiveIndex ?? 0) : undefined,
    },
    fiat: patch.fiat,
    spark: { view: <p>{SPARK}</p> },
    lightning: async () => ({ status: 'registered', address: LIGHTNING }),
    waystone: { open: { token: 't' } as NetworkSources['waystone']['open'], walletApi: {} },
  };
  return (
    <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
      <main>
        <PasskeyNetworkReceive
          key={network}
          mode="mainnet"
          networks={[network]}
          sources={sources}
          onDone={patch.onDone ?? jest.fn()}
        />
      </main>
    </GlassDesignContext.Provider>
  );
}

async function show(...args: Parameters<typeof page>) {
  const view = render(page(...args));
  await act(async () => undefined);
  return { again: async (...next: Parameters<typeof page>) => act(async () => view.rerender(page(...next))) };
}

const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));
const amount = () => screen.getByLabelText('Amount', { selector: 'input' });
const note = () => screen.getByLabelText(/^Note for the payer/);
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const form = () => screen.getByTestId('passkey-receive-amount');

async function ask(value: string, text = ''): Promise<void> {
  await press('Set an amount');
  type(amount(), value);
  type(note(), text);
  await press('Apply');
}

// The text of the code as a camera sees it: the modules of react-qr-code, over them the white square of the mark with
// the logo as a full dark disc, which is the worst it can cover.
function readCode(box: HTMLElement): string | undefined {
  const svg = box.querySelector('svg') as SVGSVGElement;
  const size = Number(svg.getAttribute('viewBox')?.split(' ')[2]);
  const paths = svg.querySelectorAll('path');
  const scale = 6;
  const quiet = 4;
  const side = (size + 2 * quiet) * scale;
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  const paint = (x: number, y: number, value: number) => {
    const offset = (y * side + x) * 4;
    pixels.fill(value, offset, offset + 3);
  };
  for (const match of (paths[paths.length - 1].getAttribute('d') ?? '').matchAll(/M (\d+) (\d+)/g)) {
    for (let dy = 0; dy < scale; dy++) {
      for (let dx = 0; dx < scale; dx++) {
        paint((Number(match[1]) + quiet) * scale + dx, (Number(match[2]) + quiet) * scale + dy, 0);
      }
    }
  }
  const mark = screen.queryByTestId('passkey-qr-mark')?.parentElement;
  if (mark) {
    const half = (Number.parseFloat(mark.style.width) / 100) * size * scale * 0.5;
    const middle = side / 2;
    for (let y = Math.round(middle - half); y < middle + half; y++) {
      for (let x = Math.round(middle - half); x < middle + half; x++) {
        const inDisc = Math.hypot(x + 0.5 - middle, y + 0.5 - middle) < half * 0.92;
        paint(x, y, inDisc ? 0 : 255);
      }
    }
  }
  return jsQR(pixels, side, side)?.data;
}

const code = () => readCode(screen.getByTestId('passkey-receive-qr'));

beforeEach(() => {
  mockReceive.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  share.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
});
afterAll(() => Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }));

// The first case of the file: the code of the screen is kept once it is there.
it('focuses the heading of an incoming payment also when the code of its screen comes later', async () => {
  const old: IncomingRow = { txid: 'old', netAmount: 1000, confirmed: true, direction: 'incoming' };
  const glass = jest.requireActual('../components/home/wallet/passkey-send-glass');
  let arrive: () => void = () => undefined;
  const load = jest
    .spyOn(sendGlassCode, 'load')
    .mockImplementation(() => new Promise((resolve) => (arrive = () => resolve(glass))));
  const { again } = await show('bitcoin', { history: [old] });
  await again('bitcoin', { history: [{ ...old, txid: 'fresh', confirmed: false }, old] });
  expect(screen.getByTestId('passkey-send-code-pending')).toBeInTheDocument();
  await act(async () => arrive());
  expect(within(await screen.findByTestId('passkey-send-done')).getByRole('heading')).toHaveFocus();
  load.mockRestore();
});

describe('the payment link of an amount', () => {
  it.each([
    [{ sats: '1' }, `bitcoin:${BITCOIN}?amount=0.00000001`],
    [{ sats: '150000000' }, `bitcoin:${BITCOIN}?amount=1.5`],
    [{ sats: '50000', note: 'Tea & cake=2' }, `bitcoin:${BITCOIN}?amount=0.0005&label=Tea%20%26%20cake%3D2`],
  ])('writes %j as the standard link', (asked, link) => {
    expect(bitcoinPaymentLink(BITCOIN, asked)).toBe(link);
  });
});

describe('a code with the sign of its network', () => {
  it.each([
    ['onchain', BITCOIN],
    ['onchain', bitcoinPaymentLink(BITCOIN, { sats: '12345678', note: 'Dinner on Saturday with everyone' })],
    ['onchain', bitcoinPaymentLink(BITCOIN, { sats: '12345678', note: 'ü'.repeat(80) })],
    ['lightning', Lnurl.addressToPaymentLink(LIGHTNING)],
    ['spark', SPARK],
  ] as [QrSign, string][])('stays readable for %s: %s', (sign, data) => {
    const { container } = render(<QrBasic data={data} frame={false} mark={<PasskeyQrMark sign={sign} />} />);
    expect(readCode(container)).toBe(data);
    const mark = screen.getByTestId('passkey-qr-mark');
    expect(mark).toHaveAttribute('data-sign', sign);
    // The sign, the last part of the mark, is white on black, never blue.
    expect(mark.lastElementChild?.firstElementChild).toHaveAttribute('fill', '#000000');
  });

  it('repairs at least 15 % and avoids the sizes whose middle holds a pattern', () => {
    expect(markedCode(BITCOIN)).toEqual({ level: 'H', size: expect.any(Number) });
    for (const length of [20, 60, 100, 150, 200, 300, 400, 700]) {
      const { level, size } = markedCode('a'.repeat(length));
      expect(['H', 'Q', 'M']).toContain(level);
      expect(size <= 41 || size >= 61 || level === 'H').toBe(true);
    }
  });
});

describe('On-Chain with an amount', () => {
  it('unfolds the amount and hands over the payment link in the code, Copy and Share', async () => {
    await show('bitcoin', { fiat: fiat() });
    expect(code()).toBe(BITCOIN);
    const row = screen.getByRole('button', { name: 'Set an amount' });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    const live = screen.getByTestId('passkey-receive-card').querySelector<HTMLElement>('[aria-live="polite"]');
    expect(live).toBeEmptyDOMElement();
    await ask('0.0005', '  Tea  ');
    expect(live).toContainElement(screen.getByTestId('passkey-receive-asked'));

    const link = `bitcoin:${BITCOIN}?amount=0.0005&label=Tea`;
    expect(code()).toBe(link);
    expect(screen.getByTestId('passkey-receive-asked')).toHaveTextContent('0.0005 BTC≈ CHF 40.00Tea');
    expect(screen.getByRole('button', { name: 'Change amount' })).toHaveAttribute('aria-expanded', 'false');
    // The address below the code stays the plain one.
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', BITCOIN);
    await press('Copy');
    expect(writeText).toHaveBeenLastCalledWith(link);
    await press('Share');
    expect(share).toHaveBeenLastCalledWith({ text: link });
  });

  it('removes the amount again and starts empty after it', async () => {
    await show('bitcoin');
    await ask('0.0005', 'Tea');
    await press('Change amount');
    expect(amount()).toHaveValue('0.0005');
    await press('Remove');
    expect(code()).toBe(BITCOIN);
    expect(screen.queryByTestId('passkey-receive-asked')).toBeNull();
    await press('Set an amount');
    expect(amount()).toHaveValue('');
    expect(note()).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('gives the focus back to its row when Apply, Enter or Remove hides the form', async () => {
    await show('bitcoin');
    await press('Set an amount');
    amount().focus();
    type(amount(), '0.0005');
    await act(async () => void fireEvent.keyDown(amount(), { key: 'Enter' }));
    const row = screen.getByRole('button', { name: 'Change amount' });
    expect(row).toHaveFocus();
    await press('Change amount');
    screen.getByRole('button', { name: 'Apply' }).focus();
    await press('Apply');
    expect(row).toHaveFocus();
    await press('Change amount');
    screen.getByRole('button', { name: 'Remove' }).focus();
    await press('Remove');
    expect(screen.getByRole('button', { name: 'Set an amount' })).toHaveFocus();
  });

  it('takes the amount in the display currency and keeps the sats over a switch of the unit', async () => {
    await show('bitcoin', { fiat: fiat() });
    await press('Set an amount');
    type(amount(), '0.00012345');
    expect(screen.getByTestId('passkey-receive-counter')).toHaveTextContent('≈ CHF 9.88');
    const units = within(within(form()).getByRole('group', { name: 'Amount' }));
    await act(async () => void fireEvent.click(units.getByRole('button', { name: 'CHF' })));
    expect(units.getByRole('button', { name: 'CHF' })).toHaveAttribute('aria-pressed', 'true');
    expect(amount()).toHaveValue('9.88');
    expect(screen.getByTestId('passkey-receive-counter')).toHaveTextContent('≈ 0.00012345 BTC');
    type(amount(), '40');
    expect(screen.getByTestId('passkey-receive-counter')).toHaveTextContent('≈ 0.0005 BTC');
    type(amount(), '');
    expect(screen.getByTestId('passkey-receive-counter')).toHaveTextContent('≈ 0 BTC');
    type(amount(), '40');
    fireEvent.keyDown(amount(), { key: 'a' });
    expect(screen.queryByTestId('passkey-receive-asked')).toBeNull();
    await act(async () => void fireEvent.keyDown(amount(), { key: 'Enter' }));
    expect(code()).toBe(`bitcoin:${BITCOIN}?amount=0.0005`);
  });

  it.each(['', '0', '0.0', 'abc', '-1'])('applies nothing for "%s", also not on Enter', async (value) => {
    await show('bitcoin');
    await press('Set an amount');
    type(amount(), value);
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    await act(async () => void fireEvent.keyDown(note(), { key: 'Enter' }));
    expect(code()).toBe(BITCOIN);
  });

  it('takes no more digits than a code holds, and shows the longest entry as a code', async () => {
    await show('bitcoin');
    await press('Set an amount');
    const longest = Number(amount().getAttribute('maxlength'));
    expect(longest).toBeGreaterThan(0);
    type(amount(), '9'.repeat(longest));
    type(note(), 'ü'.repeat(Number(note().getAttribute('maxlength'))));
    await press('Apply');
    expect(code()).toContain(`amount=${'9'.repeat(longest)}&label=`);
  });

  it('offers BTC alone and shows no value without a price', async () => {
    await show('bitcoin', { fiat: { currency: 'CHF', load: () => Promise.reject(new Error('no price')) } });
    await press('Set an amount');
    type(amount(), '0.0005');
    expect(within(form()).queryByRole('group', { name: 'Amount' })).toBeNull();
    // The unit stands there, and a screen reader says it with the field.
    expect(within(form()).getByText('BTC')).toBeInTheDocument();
    expect(amount()).toHaveAccessibleDescription('BTC');
    expect(screen.queryByTestId('passkey-receive-counter')).toBeNull();
    await press('Apply');
    expect(screen.getByTestId('passkey-receive-asked')).toHaveTextContent(/^0\.0005 BTC$/);
  });

  it('marks a test value and a price that is not current, in the form and above the code', async () => {
    await show('bitcoin', { fiat: fiat({ testValue: true, stale: true }) });
    await press('Set an amount');
    expect(within(form()).getByText(PRICES_NOT_CURRENT)).toBeInTheDocument();
    expect(within(form()).getByText(TEST_VALUE_HINT)).toBeInTheDocument();
    type(amount(), '0.0005');
    await press('Apply');
    const asked = within(screen.getByTestId('passkey-receive-asked'));
    expect(asked.getByText(PRICES_NOT_CURRENT)).toBeInTheDocument();
    expect(asked.getByText(TEST_VALUE_HINT)).toBeInTheDocument();
  });

  it('asks for no amount while there is no address', async () => {
    await show('bitcoin', {
      read: () => {
        throw new Error('not derived');
      },
    });
    expect(screen.getByTestId('passkey-deposit-error')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-receive-amount')).toBeNull();
  });
});

describe('a payment that comes in while Receive is open', () => {
  beforeAll(preloadSendGlass);

  const old: IncomingRow = { txid: 'old', netAmount: 1000, confirmed: true, direction: 'incoming' };
  const sent: IncomingRow = { txid: 'sent', netAmount: -500, confirmed: false, direction: 'outgoing' };
  const fresh: IncomingRow = { txid: 'fresh', netAmount: 50000, confirmed: false, direction: 'incoming' };

  it('takes the place of the code, first on its way, then received, and leads back with Done', async () => {
    const onDone = jest.fn();
    const { again } = await show('bitcoin', { history: [old], onDone });
    await ask('0.0005', 'Tea');
    const sentBefore = { ...sent, confirmed: true };
    await again('bitcoin', { history: [sentBefore, old], onDone });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();

    await again('bitcoin', { history: [fresh, sentBefore, old], receiveIndex: 1, onDone });
    const done = screen.getByTestId('passkey-send-done');
    expect(done).toHaveTextContent(PAYMENT_INCOMING);
    // A clock until the network confirmed the payment, then the check.
    const clock = () => screen.getByTestId('passkey-send-done').querySelector('.wtk-done-check circle');
    expect(clock()).toBeInTheDocument();
    expect(done).toHaveTextContent('+0.0005 BTC');
    expect(done).toHaveTextContent('On-Chain');
    expect(done).toHaveTextContent('Tea');
    expect(done).toHaveTextContent('Waiting for confirmation');
    expect(within(done).getByRole('heading')).toHaveFocus();
    expect(screen.queryByTestId('passkey-receive-qr')).toBeNull();

    await again('bitcoin', { history: [{ ...fresh, confirmed: true }, sentBefore, old], receiveIndex: 1, onDone });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(SPARK_RECEIVE_PAID);
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Confirmed');
    expect(clock()).toBeNull();
    await press('Done');
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('takes the history that comes in late as known, and needs no asked amount', async () => {
    const { again } = await show('bitcoin');
    await again('bitcoin', { history: [old] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, old] });
    expect(screen.getByTestId('passkey-send-done')).not.toHaveTextContent('Note');
  });

  it('announces no older payment that the sync finds while the page is open', async () => {
    const { again } = await show('bitcoin', { history: [], complete: false });
    await again('bitcoin', { history: [old], complete: false });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    // The first complete answer is what the page knows, with every row the sync found.
    const older: IncomingRow = { ...old, txid: 'older' };
    await again('bitcoin', { history: [old, older], complete: true });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, old, older], complete: true });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('waits for the complete answer of a later sync, and keeps a payment it announced', async () => {
    const { again } = await show('bitcoin', { history: [old], complete: true });
    await again('bitcoin', { history: [fresh, old], complete: false });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, old], complete: true });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    await again('bitcoin', { history: [{ ...fresh, confirmed: true }, old], complete: false });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(SPARK_RECEIVE_PAID);
  });

  it('announces no older payment that moves into a history wallet-api cut, only one that waits for its block', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...old, txid: 'older' };
    const { again } = await show('bitcoin', { history: [sent, old], ...cut });
    // The sent payment left the list, so the next older one shows at its end.
    await again('bitcoin', { history: [old, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, old], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    // Once announced it stays, also when its block is there.
    await again('bitcoin', { history: [{ ...fresh, confirmed: true }, old], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(SPARK_RECEIVE_PAID);
  });

  it('announces no older payment when a history wallet-api cut becomes whole', async () => {
    const older: IncomingRow = { ...old, txid: 'older' };
    const { again } = await show('bitcoin', { history: [sent, old], historyComplete: false });
    await again('bitcoin', { history: [old, older], historyComplete: true });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, old, older], historyComplete: true });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('announces a payment whose block came at once, also when the history is cut later', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await again('bitcoin', { history: [{ ...fresh, confirmed: true }, old], historyComplete: false });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(SPARK_RECEIVE_PAID);
  });

  it('takes a known payment with a raised fee as the known one, and only a payment of its amount', async () => {
    const waiting: IncomingRow = { ...fresh, txid: 'waiting' };
    const { again } = await show('bitcoin', { history: [waiting, old] });
    await again('bitcoin', { history: [{ ...waiting, txid: 'raised' }, old] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    // Raised once more, and its block is there at once.
    await again('bitcoin', { history: [{ ...waiting, txid: 'raised again', confirmed: true }, old] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    // Nothing waits any more, so a payment of the same amount is a new one.
    await again('bitcoin', { history: [fresh, { ...waiting, txid: 'raised again', confirmed: true }, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('takes a raised fee as the known payment also when it was gone for an answer, and only once', async () => {
    const waiting: IncomingRow = { ...fresh, txid: 'waiting' };
    const raised: IncomingRow = { ...waiting, txid: 'raised', confirmed: true };
    const { again } = await show('bitcoin', { history: [waiting, old] });
    await again('bitcoin', { history: [old] });
    await again('bitcoin', { history: [raised, old] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, raised, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it.each([true, false])(
    'announces a payment of the same amount that stood beside the known one (complete answer %s)',
    async (complete) => {
      const waiting: IncomingRow = { ...fresh, txid: 'waiting' };
      const other: IncomingRow = { ...fresh, txid: 'other', netAmount: 7000 };
      const { again } = await show('bitcoin', { history: [waiting, old] });
      await again('bitcoin', { history: [other, fresh, waiting, old], complete });
      await again('bitcoin', { history: [other, fresh, old] });
      expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.00007 BTC');
      await again('bitcoin', { history: [fresh, old] });
      expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    },
  );

  it('knows a payment of the sync also when the first complete answer lacks it', async () => {
    const { again } = await show('bitcoin', { history: [fresh], complete: false });
    await again('bitcoin', { history: [], complete: true });
    await again('bitcoin', { history: [{ ...fresh, confirmed: true }] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', {
      history: [
        { ...fresh, txid: 'later' },
        { ...fresh, confirmed: true },
      ],
    });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it.each([true, false])(
    'takes a raised fee during the sync as the known payment, and only once (complete answer %s)',
    async (complete) => {
      const raised: IncomingRow = { ...fresh, txid: 'raised' };
      const { again } = await show('bitcoin', { history: [fresh, old], complete: false });
      await again('bitcoin', { history: [raised, old], complete });
      await again('bitcoin', { history: [{ ...raised, confirmed: true }, old] });
      expect(screen.queryByTestId('passkey-send-done')).toBeNull();
      await again('bitcoin', { history: [{ ...fresh, txid: 'later' }, { ...raised, confirmed: true }, old] });
      expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    },
  );

  it.each([0, 1, 2])(
    'takes a raised fee that got its block during the sync as the known payment, and only once (%i answers before)',
    async (before) => {
      const raised: IncomingRow = { ...fresh, txid: 'raised', confirmed: true };
      const { again } = await show('bitcoin', { history: [fresh], complete: false });
      for (let count = 0; count < before; count++) await again('bitcoin', { history: [raised], complete: false });
      await again('bitcoin', { history: [raised], complete: true, historyComplete: true });
      expect(screen.queryByTestId('passkey-send-done')).toBeNull();
      await again('bitcoin', { history: [{ ...fresh, txid: 'later' }, raised], complete: true, historyComplete: true });
      expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    },
  );

  it.each([true, false])(
    'takes one raised fee of the sync for one of two known payments (incomplete answer before %s)',
    async (before) => {
      const second: IncomingRow = { ...fresh, txid: 'second' };
      const raised: IncomingRow = { ...fresh, txid: 'raised' };
      const { again } = await show('bitcoin', { history: [fresh, second, old], complete: false });
      if (before) await again('bitcoin', { history: [raised, old], complete: false });
      await again('bitcoin', { history: [raised, old] });
      await again('bitcoin', { history: [{ ...fresh, txid: 'second raised' }, raised, old] });
      expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    },
  );

  it.each([{ complete: false }, { complete: true, historyComplete: false }])(
    'takes no older payment of a sync for the raised fee of a known one (%j)',
    async (answer) => {
      const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
      const { again } = await show('bitcoin', { history: [fresh, old], complete: false });
      await again('bitcoin', { history: [old, older], ...answer });
      await again('bitcoin', { history: [old, older], complete: true, historyComplete: false });
      await again('bitcoin', { history: [{ ...fresh, txid: 'raised' }, old, older] });
      expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    },
  );

  it('takes one raised fee for one of two known payments, also while the other one is gone for more answers', async () => {
    const second: IncomingRow = { ...fresh, txid: 'second' };
    const raised: IncomingRow = { ...fresh, txid: 'raised' };
    const { again } = await show('bitcoin', { history: [fresh, second, old] });
    await again('bitcoin', { history: [raised, old] });
    await again('bitcoin', { history: [raised, old] });
    await again('bitcoin', { history: [{ ...fresh, txid: 'second raised' }, raised, old] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  // Two known payments of one amount, `first` and `second`, and their raised fees.
  const first: IncomingRow = { ...fresh, txid: 'first' };
  const second: IncomingRow = { ...fresh, txid: 'second' };
  const firstRaised: IncomingRow = { ...fresh, txid: 'first raised' };
  const secondRaised: IncomingRow = { ...fresh, txid: 'second raised' };
  const firstReceived: IncomingRow = { ...firstRaised, confirmed: true };

  it.each([
    ['both fees are raised during the sync', [second, firstReceived], [secondRaised, firstReceived]],
    ['one of them is gone for an answer of the sync', [firstRaised], [firstRaised, second]],
  ])('announces a new payment beside two known ones when %s', async (_case, sync, known) => {
    const { again } = await show('bitcoin', { history: [second, first], complete: false });
    await again('bitcoin', { history: sync, complete: false });
    await again('bitcoin', { history: known });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, ...known] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  // The network may also take the first version of a payment into a block after its fee was raised.
  it.each([
    ['the first', [firstRaised, secondRaised]],
    ['the second', [secondRaised, firstRaised]],
  ])('knows both payments when the block takes one without its raised fee (%s one on top)', async (_case, raised) => {
    const received: IncomingRow = { ...first, confirmed: true };
    const { again } = await show('bitcoin', { history: [first, second] });
    await again('bitcoin', { history: raised });
    await again('bitcoin', { history: [secondRaised, received] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, secondRaised, received] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('announces a new payment when a known one of its amount, which had its block, left a cut history', async () => {
    const cut = { complete: true, historyComplete: false };
    const { again } = await show('bitcoin', { history: [old, { ...first, confirmed: true }], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('announces a new payment after the block took a payment of the sync without its raised fee', async () => {
    const received: IncomingRow = { ...first, confirmed: true };
    const { again } = await show('bitcoin', { history: [first], complete: false });
    await again('bitcoin', { history: [firstRaised] });
    await again('bitcoin', { history: [received] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, received] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it.each([
    ['waits for its block in a cut history', firstRaised, false],
    ['has its block in a whole history', firstReceived, true],
  ])('takes the raised fee as the only known payment when it %s', async (_case, raised, historyComplete) => {
    const { again } = await show('bitcoin', { history: [first], historyComplete });
    await again('bitcoin', { history: [raised], historyComplete });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('announces the new payment and not the raised fee beside it, and nothing once it is withdrawn', async () => {
    const { again } = await show('bitcoin', { history: [second, first] });
    await again('bitcoin', { history: [secondRaised] });
    await again('bitcoin', { history: [fresh, first, secondRaised] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    await again('bitcoin', { history: [first, secondRaised] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment that moves into a cut history for the raised fee of a known one', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const raised: IncomingRow = { ...fresh, txid: 'raised' };
    const { again } = await show('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [old, older], ...cut });
    await again('bitcoin', { history: [raised, old], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes a raised fee with its block in a cut history as the known payment, and only once', async () => {
    const cut = { complete: true, historyComplete: false };
    const raised: IncomingRow = { ...fresh, txid: 'raised', confirmed: true };
    const { again } = await show('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [raised, old], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [{ ...fresh, txid: 'later' }, raised], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('announces a payment that stood beside the known one also after the fee of that one was raised', async () => {
    const waiting: IncomingRow = { ...fresh, txid: 'waiting' };
    const other: IncomingRow = { ...fresh, txid: 'other', netAmount: 7000 };
    const { again } = await show('bitcoin', { history: [waiting] });
    await again('bitcoin', { history: [other, fresh, waiting] });
    await again('bitcoin', { history: [other, { ...waiting, txid: 'raised' }] });
    await again('bitcoin', { history: [other, fresh] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.00007 BTC');
    await again('bitcoin', { history: [fresh] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
  });

  it('announces a payment beside the known one that left the history for the answer of its raised fee', async () => {
    const waiting: IncomingRow = { ...fresh, txid: 'waiting' };
    const { again } = await show('bitcoin', { history: [waiting, old] });
    await again('bitcoin', { history: [fresh, waiting, old] });
    await again('bitcoin', { history: [{ ...waiting, txid: 'raised' }, old] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it.each([true, false])(
    'announces a payment taken for the known one once that one is back beside it (complete answer %s)',
    async (complete) => {
      const waiting: IncomingRow = { ...fresh, txid: 'waiting' };
      const { again } = await show('bitcoin', { history: [waiting, old] });
      await again('bitcoin', { history: [fresh, old] });
      expect(screen.queryByTestId('passkey-send-done')).toBeNull();
      await again('bitcoin', { history: [fresh, waiting, old], complete });
      await again('bitcoin', { history: [fresh, old] });
      expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    },
  );

  it('announces a payment taken for the second raised fee once the first known one is back beside it', async () => {
    const waiting: IncomingRow = { ...fresh, txid: 'waiting' };
    const { again } = await show('bitcoin', { history: [waiting, old] });
    await again('bitcoin', { history: [{ ...fresh, txid: 'raised' }, old] });
    await again('bitcoin', { history: [fresh, old] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, waiting, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('knows the raised fee of a payment that came back in an incomplete answer', async () => {
    const waiting: IncomingRow = { ...fresh, txid: 'waiting' };
    const { again } = await show('bitcoin', { history: [waiting, old] });
    await again('bitcoin', { history: [fresh, old] });
    await again('bitcoin', { history: [fresh, waiting, old], complete: false });
    await again('bitcoin', { history: [{ ...fresh, txid: 'raised' }, old] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('announces a new payment beside the known one after a raised fee that came to nothing', async () => {
    const waiting: IncomingRow = { ...fresh, txid: 'waiting' };
    const { again } = await show('bitcoin', { history: [waiting, old] });
    await again('bitcoin', { history: [{ ...fresh, txid: 'raised' }, old] });
    await again('bitcoin', { history: [waiting, old] });
    await again('bitcoin', { history: [fresh, waiting, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('keeps a raised fee known when the old payment comes back alone for an answer', async () => {
    const waiting: IncomingRow = { ...fresh, txid: 'waiting' };
    const raised: IncomingRow = { ...fresh, txid: 'raised' };
    const { again } = await show('bitcoin', { history: [waiting, old] });
    await again('bitcoin', { history: [raised, old] });
    await again('bitcoin', { history: [waiting, old] });
    await again('bitcoin', { history: [raised, old] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    // The known payment is that one alone, so a further one of its amount is new.
    await again('bitcoin', { history: [fresh, { ...raised, confirmed: true }, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('announces a payment of another amount in the answer in which a known one is gone', async () => {
    const { again } = await show('bitcoin', { history: [{ ...fresh, txid: 'waiting', netAmount: 7000 }, old] });
    await again('bitcoin', { history: [fresh, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
  });

  it('keeps a new payment announced when a known one leaves the history', async () => {
    const waiting: IncomingRow = { ...fresh, txid: 'waiting' };
    const other: IncomingRow = { ...waiting, txid: 'other', netAmount: 7000 };
    const { again } = await show('bitcoin', { history: [waiting, other, old] });
    await again('bitcoin', { history: [fresh, waiting, other, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    // The known one comes back with a raised fee and the same amount: it is the known one, not a further payment, also
    // once the announced one gets a raised fee itself and its block, or is withdrawn.
    const raised: IncomingRow = { ...waiting, txid: 'raised' };
    await again('bitcoin', { history: [fresh, raised, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    await again('bitcoin', { history: [{ ...fresh, txid: 'fresh raised', confirmed: true }, raised, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(SPARK_RECEIVE_PAID);
    await again('bitcoin', { history: [raised, old] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('keeps the announced payment while a later one comes in, and shows that one once the first is withdrawn', async () => {
    const later: IncomingRow = { ...fresh, txid: 'later', netAmount: 7000 };
    const { again } = await show('bitcoin', { history: [old] });
    await again('bitcoin', { history: [fresh, old] });
    await again('bitcoin', { history: [later, fresh, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    await again('bitcoin', { history: [later, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.00007 BTC');
  });

  it('takes a raised fee for that of the payment on screen and not of one that was withdrawn', async () => {
    const cut = { complete: true, historyComplete: false };
    const later: IncomingRow = { ...fresh, txid: 'later' };
    const { again } = await show('bitcoin', { history: [old], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [later, fresh, old], ...cut });
    await again('bitcoin', { history: [later, old], ...cut });
    await again('bitcoin', { history: [{ ...later, txid: 'later raised', confirmed: true }, old], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(SPARK_RECEIVE_PAID);
  });

  it('keeps a payment with its first txid again below a later one, also after another was withdrawn', async () => {
    const cut = { complete: true, historyComplete: false };
    const later: IncomingRow = { ...fresh, txid: 'later' };
    const other: IncomingRow = { ...fresh, txid: 'other', netAmount: 7000 };
    const { again } = await show('bitcoin', { history: [old], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [later, fresh, old], ...cut });
    await again('bitcoin', { history: [later, old], ...cut });
    await again('bitcoin', { history: [{ ...later, txid: 'later raised' }, old], ...cut });
    await again('bitcoin', { history: [other, { ...later, confirmed: true }, old], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(SPARK_RECEIVE_PAID);
  });

  it('stays with the payment on screen when one it had taken for the same stood beside it and is gone', async () => {
    const later: IncomingRow = { ...fresh, txid: 'later' };
    const other: IncomingRow = { ...fresh, txid: 'other', netAmount: 7000 };
    const { again } = await show('bitcoin', { history: [old] });
    await again('bitcoin', { history: [fresh, old] });
    await again('bitcoin', { history: [later, old] });
    await again('bitcoin', { history: [later, fresh, old] });
    await again('bitcoin', { history: [later, old] });
    await again('bitcoin', { history: [other, { ...later, txid: 'later raised' }, old] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
  });

  it('keeps the payment on screen when its raised fee has its block at the end of a cut history', async () => {
    const cut = { complete: true, historyComplete: false };
    const raised: IncomingRow = { ...fresh, txid: 'fresh raised', confirmed: true };
    const { again } = await show('bitcoin', { history: [old, { ...old, txid: 'older' }], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [sent, fresh], ...cut });
    // Every payment the page knew with its block was pushed out, so the last row cannot be an older one.
    await again('bitcoin', { history: [sent, raised], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(SPARK_RECEIVE_PAID);
  });

  it('keeps it also when an answer of a sync held the raised fee first', async () => {
    const cut = { complete: true, historyComplete: false };
    const raised: IncomingRow = { ...fresh, txid: 'fresh raised', confirmed: true };
    const { again } = await show('bitcoin', { history: [old, { ...old, txid: 'older' }], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [sent, fresh], ...cut });
    await again('bitcoin', { history: [sent, raised], ...cut, complete: false });
    await again('bitcoin', { history: [sent, raised], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
  });

  it('takes no older payment for the one on screen when an incomplete answer lacks the known one', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const { again } = await show('bitcoin', { history: [sent, old], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [older], ...cut, complete: false });
    await again('bitcoin', { history: [old, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment for a known one when one that moved in with it is pushed out again', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const { again } = await show('bitcoin', { history: [fresh, sent, old], ...cut });
    await again('bitcoin', { history: [old, older, { ...old, txid: 'oldest' }], ...cut });
    // The oldest one tells nothing about the older one: both moved in together.
    await again('bitcoin', { history: [{ ...fresh, txid: 'fresh raised' }, old, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment for the one that was on screen when one that moved in with it is pushed out', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const sentToo: IncomingRow = { ...sent, txid: 'sent too' };
    const { again } = await show('bitcoin', { history: [sent, sentToo, old], ...cut });
    await again('bitcoin', { history: [fresh, sent, sentToo], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    await again('bitcoin', { history: [old, older, { ...old, txid: 'oldest' }], ...cut });
    await again('bitcoin', { history: [{ ...sent, txid: 'sent later' }, old, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment for the one on screen when a reorganised chain dropped the known one above it', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const dropped: IncomingRow = { ...old, txid: 'dropped' };
    const { again } = await show('bitcoin', { history: [dropped, old], ...cut });
    await again('bitcoin', { history: [fresh, dropped], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    // The old one stood below the dropped one, so that one was not pushed out.
    await again('bitcoin', { history: [old, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('knows that the chain was reorganised also by a payment that was listed below another one before', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const dropped: IncomingRow = { ...old, txid: 'dropped' };
    const droppedToo: IncomingRow = { ...old, txid: 'dropped too' };
    const { again } = await show('bitcoin', { history: [dropped, old], ...cut });
    await again('bitcoin', { history: [droppedToo, dropped], ...cut });
    await again('bitcoin', { history: [fresh, droppedToo], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    await again('bitcoin', { history: [old, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it.each([
    ['with its block', true],
    ['still waiting for it', false],
  ])(
    'takes no older payment for the one on screen below one that stood above the dropped one, %s',
    async (_, confirmed) => {
      const cut = { complete: true, historyComplete: false };
      const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
      const upper: IncomingRow = { ...sent, txid: 'upper' };
      const { again } = await show('bitcoin', { history: [{ ...upper, confirmed }, old], ...cut });
      await again('bitcoin', { history: [fresh, { ...upper, confirmed }], ...cut });
      expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
      // The old one stood last, so no payment from below it can tell that the chain was reorganised.
      await again('bitcoin', { history: [{ ...upper, confirmed: true }, older], ...cut });
      expect(screen.queryByTestId('passkey-send-done')).toBeNull();
      // Nor once the one that told of it is pushed out: the first answer with the older payment decided.
      await again('bitcoin', { history: [{ ...sent, txid: 'sent later' }, older], ...cut });
      await again('bitcoin', { history: [{ ...sent, txid: 'sent later', confirmed: true }, older], ...cut });
      expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    },
  );

  it('takes no older payment for the one on screen also once the payments that told of the reorganised chain are gone', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const dropped: IncomingRow = { ...old, txid: 'dropped' };
    const { again } = await show('bitcoin', { history: [dropped, old], ...cut });
    await again('bitcoin', { history: [fresh, dropped], ...cut });
    await again('bitcoin', { history: [old, older], ...cut });
    await again('bitcoin', { history: [sent, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment for the one on screen when the history holds none of the payments it held before', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const { again } = await show('bitcoin', { history: [sent, old], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    await again('bitcoin', { history: [older, { ...old, txid: 'oldest' }], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it.each([
    ['waited for its block', false],
    ['had its block', true],
  ])('takes no older payment for the one on screen once the known one lost its block, another %s', async (_, had) => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const { again } = await show('bitcoin', { history: [{ ...sent, confirmed: had }, old], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [fresh, { ...old, confirmed: false }], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    // Both were withdrawn. What had its block before the chain was reorganised proves nothing any more.
    await again('bitcoin', { history: [{ ...sent, txid: 'sent later' }, fresh], ...cut });
    await again('bitcoin', { history: [{ ...sent, txid: 'sent later' }, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment for the one on screen when only an incomplete answer lacked the known one above it', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const back: IncomingRow = { ...sent, txid: 'back' };
    const { again } = await show('bitcoin', { history: [sent, old], ...cut });
    await again('bitcoin', { history: [back, sent], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    await again('bitcoin', { history: [back, older], ...cut, complete: false });
    await again('bitcoin', { history: [old, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment for the one on screen once an incomplete answer showed the known one without its block', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const { again } = await show('bitcoin', { history: [sent, old], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [fresh, { ...old, confirmed: false }], ...cut, complete: false });
    await again('bitcoin', { history: [{ ...sent, txid: 'sent later' }, fresh], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    await again('bitcoin', { history: [{ ...sent, txid: 'sent later' }, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment for the one on screen after a history that is not cut lacked the known one', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const { again } = await show('bitcoin', { history: [sent, old], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [fresh], complete: true, historyComplete: true });
    await again('bitcoin', { history: [{ ...sent, txid: 'sent later' }, fresh], ...cut });
    await again('bitcoin', { history: [{ ...sent, txid: 'sent later' }, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment of a sync for the one on screen when a known one was listed without it since', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const { again } = await show('bitcoin', { history: [sent, old], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [older], ...cut, complete: false });
    await again('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [{ ...sent, txid: 'sent later' }, fresh], ...cut });
    await again('bitcoin', { history: [{ ...sent, txid: 'sent later' }, older], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment for a known one when the payments that left the history still waited for their block', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const { again } = await show('bitcoin', { history: [fresh, sent], ...cut });
    // A payment that waits can be withdrawn, so its absence does not tell that the list moved on.
    await again('bitcoin', { history: [old, older], ...cut });
    await again('bitcoin', { history: [{ ...fresh, txid: 'fresh raised' }, old], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment for the one on screen when the known one is missing in a history that is not cut', async () => {
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const { again } = await show('bitcoin', { history: [sent, old], historyComplete: false });
    await again('bitcoin', { history: [fresh, old], historyComplete: false });
    await again('bitcoin', { history: [older], historyComplete: true });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('takes no older payment for a known one when an incomplete answer held one below it alone', async () => {
    const cut = { complete: true, historyComplete: false };
    const older: IncomingRow = { ...fresh, txid: 'older', confirmed: true };
    const { again } = await show('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [{ ...old, txid: 'oldest' }], ...cut, complete: false });
    await again('bitcoin', { history: [old, older], ...cut });
    await again('bitcoin', { history: [{ ...fresh, txid: 'fresh raised' }, old], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('announces a payment it saw waiting in a cut history also when it has its block by then', async () => {
    const cut = { complete: true, historyComplete: false };
    const later: IncomingRow = { ...fresh, txid: 'later', netAmount: 7000 };
    const { again } = await show('bitcoin', { history: [old], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    await again('bitcoin', { history: [later, fresh, old], ...cut });
    await again('bitcoin', { history: [{ ...later, txid: 'later raised', confirmed: true }, old], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.00007 BTC');
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(SPARK_RECEIVE_PAID);
  });

  it.each([true, false])('follows a raised fee of the payment on screen below a later one (%s)', async (whole) => {
    const state = { complete: true, historyComplete: whole };
    const later: IncomingRow = { ...fresh, txid: 'later', netAmount: 7000 };
    const freshRaised: IncomingRow = { ...fresh, txid: 'fresh raised', confirmed: true };
    const { again } = await show('bitcoin', { history: [old], ...state });
    await again('bitcoin', { history: [fresh, old], ...state });
    await again('bitcoin', { history: [later, fresh, old], ...state });
    await again('bitcoin', { history: [later, freshRaised, old], ...state });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(SPARK_RECEIVE_PAID);
  });

  it.each([
    ['first', firstRaised, secondRaised, { ...first, confirmed: true }, secondRaised],
    ['second', firstRaised, secondRaised, { ...second, confirmed: true }, firstRaised],
    ['first', secondRaised, firstRaised, { ...first, confirmed: true }, secondRaised],
    ['second', secondRaised, firstRaised, { ...second, confirmed: true }, firstRaised],
  ])('knows both payments when the block takes the %s and one fee was raised before', async (_case, ...rows) => {
    const [early, late, received, waiting] = rows;
    const { again } = await show('bitcoin', { history: [first, second] });
    await again('bitcoin', { history: [early] });
    await again('bitcoin', { history: [late, early] });
    await again('bitcoin', { history: [received, waiting] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, received, waiting] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('announces a new payment after a known one got its block, also when that one left and came back', async () => {
    const cut = { complete: true, historyComplete: false };
    const received: IncomingRow = { ...first, confirmed: true };
    const { again } = await show('bitcoin', { history: [old, received], ...cut });
    await again('bitcoin', { history: [fresh, old], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    // The known one moves into the list again, with the block it had before the new payment came.
    await again('bitcoin', { history: [old, received], ...cut });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, old], ...cut });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
  });

  it('shows the new payment in place of a raised fee it had taken for one', async () => {
    const { again } = await show('bitcoin', { history: [first] });
    await again('bitcoin', { history: [fresh], complete: false });
    await again('bitcoin', { history: [firstRaised, fresh] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    // The known payment is back beside the new one, so the raised fee is the one that belongs to it.
    await again('bitcoin', { history: [first, fresh], complete: false });
    await again('bitcoin', { history: [fresh, firstReceived] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Waiting for confirmation');
  });

  it('keeps the payment on screen while it can still be the new one of three', async () => {
    const later: IncomingRow = { ...fresh, txid: 'later', confirmed: true };
    const { again } = await show('bitcoin', { history: [first, second] });
    await again('bitcoin', { history: [firstRaised] });
    await again('bitcoin', { history: [fresh, second] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, firstRaised, later] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Waiting for confirmation');
    // The raised fee belongs to the second known one now, so the payment on screen or the later one is the new one.
    await again('bitcoin', { history: [firstRaised, first], complete: false });
    await again('bitcoin', { history: [fresh, firstRaised, later] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Waiting for confirmation');
  });

  it('follows the raised fee of a new payment beside the raised fee of a known one', async () => {
    const freshRaised: IncomingRow = { ...fresh, txid: 'fresh raised' };
    const { again } = await show('bitcoin', { history: [first] });
    await again('bitcoin', { history: [firstRaised] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    await again('bitcoin', { history: [fresh, firstRaised] });
    await again('bitcoin', { history: [freshRaised, firstRaised] });
    // Only the known one has its block, so the payment on screen is the new one.
    await again('bitcoin', { history: [freshRaised, firstReceived] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Waiting for confirmation');
    await again('bitcoin', { history: [firstReceived] });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();
  });

  it('keeps a new payment on screen when a history holds it without its raised fee again', async () => {
    const freshRaised: IncomingRow = { ...fresh, txid: 'fresh raised' };
    const { again } = await show('bitcoin', { history: [first, second] });
    await again('bitcoin', { history: [firstRaised] });
    await again('bitcoin', { history: [fresh, firstRaised] });
    await again('bitcoin', { history: [fresh, second] });
    await again('bitcoin', { history: [freshRaised, first, second] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
    // Both known ones are told apart from it, so the earlier txid is the same new payment.
    await again('bitcoin', { history: [fresh, second] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('keeps the payment on screen when the page gave up drawing an answer without it', async () => {
    const later: IncomingRow = { ...fresh, txid: 'later', netAmount: 7000 };
    const never = new Promise<void>(() => undefined);
    const Wait = ({ on }: { on: boolean }): null => {
      if (on) use(never);
      return null;
    };
    const tree = (history: IncomingRow[], wait = false) => (
      <Suspense>
        {page('bitcoin', { history })}
        <Wait on={wait} />
      </Suspense>
    );
    const view = render(tree([old]));
    await act(async () => undefined);
    await act(async () => view.rerender(tree([fresh, old])));
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    await act(async () => startTransition(() => view.rerender(tree([old], true))));
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    await act(async () => view.rerender(tree([later, fresh, old])));
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
  });

  it('announces a new payment also after so many raised fees that not every way to read them can be tried', async () => {
    const known = Array.from({ length: 6 }, (_, index) => ({ ...fresh, txid: `known ${index}` }));
    const { again } = await show('bitcoin', { history: known });
    for (let count = 0; count < 12; count++) {
      await again('bitcoin', { history: [{ ...fresh, txid: `raised ${count}` }] });
      expect(screen.queryByTestId('passkey-send-done')).toBeNull();
    }
    await again('bitcoin', { history: [fresh, ...known] });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent(PAYMENT_INCOMING);
  });

  it('shows the asked amount again, also in its form, when the payment is withdrawn', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [fresh, old] });
    expect(screen.queryByTestId('passkey-receive-qr')).toBeNull();
    await again('bitcoin', { history: [old] });
    const link = `bitcoin:${BITCOIN}?amount=0.0005&label=Tea`;
    expect(code()).toBe(link);
    await press('Change amount');
    expect(amount()).toHaveValue('0.0005');
    expect(note()).toHaveValue('Tea');
    await press('Apply');
    expect(code()).toBe(link);
  });

  it('shows the note of the request only with a payment of the asked amount', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [{ ...fresh, netAmount: 49999 }, old], receiveIndex: 1 });
    const done = screen.getByTestId('passkey-send-done');
    expect(done).toHaveTextContent('+0.00049999 BTC');
    expect(done).not.toHaveTextContent('Tea');
  });

  it('shows no note with a payment to an earlier address, also of the asked amount', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    // wallet-api names the same address on: the one of the request was not paid.
    await again('bitcoin', { history: [fresh, old] });
    const done = screen.getByTestId('passkey-send-done');
    expect(done).toHaveTextContent('+0.0005 BTC');
    expect(done).not.toHaveTextContent('Tea');
  });

  it('shows the note also when the address of the request was named as paid before the payment is announced', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [fresh, old], receiveIndex: 1, complete: false });
    expect(code()).toBe(`bitcoin:${NEXT_BITCOIN}?amount=0.0005&label=Tea`);
    await again('bitcoin', { history: [fresh, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Tea');
  });

  it('shows no note once the address of the request is used after the payment on screen', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [fresh, old] });
    await again('bitcoin', { history: [{ ...fresh, txid: 'later', netAmount: 7000 }, fresh, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    expect(screen.getByTestId('passkey-send-done')).not.toHaveTextContent('Tea');
  });

  it('shows no note when an own payment beside it can have used the address for its change', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [fresh, { ...sent, confirmed: true }, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).not.toHaveTextContent('Tea');
  });

  it('shows no note while an own payment waits, whose change can count as paid only after it is listed', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [sent, old] });
    await again('bitcoin', { history: [fresh, sent, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    expect(screen.getByTestId('passkey-send-done')).not.toHaveTextContent('Tea');
  });

  it('shows no note when the complete answer lists another payment that an incomplete one lacked', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [fresh, old], receiveIndex: 1, complete: false });
    const beside: IncomingRow = { ...fresh, txid: 'beside', netAmount: 7000 };
    await again('bitcoin', { history: [fresh, beside, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    expect(screen.getByTestId('passkey-send-done')).not.toHaveTextContent('Tea');
  });

  it.each([
    ['before it', 1],
    ['in the same answer', 0],
  ])('shows no note with a payment that can be a raised fee when a third one came %s', async (_, first) => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [fresh, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Tea');
    const third: IncomingRow = { ...fresh, txid: 'third', netAmount: 7000 };
    if (first) await again('bitcoin', { history: [third, fresh, old], receiveIndex: 1 });
    // The third one can have paid the address of the request too, and this one an earlier address.
    await again('bitcoin', { history: [{ ...fresh, txid: 'other' }, third, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    expect(screen.getByTestId('passkey-send-done')).not.toHaveTextContent('Tea');
  });

  it('keeps the note of a raised fee when another payment comes after it', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [fresh, old], receiveIndex: 1 });
    const raised: IncomingRow = { ...fresh, txid: 'fresh raised' };
    await again('bitcoin', { history: [raised, old], receiveIndex: 1 });
    await again('bitcoin', { history: [{ ...fresh, txid: 'later', netAmount: 7000 }, raised, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Tea');
  });

  it('shows no note of a request that was made after the payment came', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await again('bitcoin', { history: [fresh, old], receiveIndex: 1, complete: false });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [fresh, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    expect(screen.getByTestId('passkey-send-done')).not.toHaveTextContent('Tea');
  });

  it('keeps the note when the fee of the payment is raised', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [fresh, old], receiveIndex: 1 });
    await again('bitcoin', { history: [{ ...fresh, txid: 'fresh raised' }, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Tea');
  });

  it('shows no note when wallet-api names more than the next address, so another one was paid', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [fresh, old], receiveIndex: 2 });
    const done = screen.getByTestId('passkey-send-done');
    expect(done).toHaveTextContent('+0.0005 BTC');
    expect(done).not.toHaveTextContent('Tea');
  });

  it('takes the note away when the payment is withdrawn and one to an earlier address comes in its place', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [fresh, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Tea');
    // wallet-api names the address of the request again, so nothing that is left paid it.
    const other: IncomingRow = { ...fresh, txid: 'other' };
    await again('bitcoin', { history: [other, old], receiveIndex: 0 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    expect(screen.getByTestId('passkey-send-done')).not.toHaveTextContent('Tea');
    // A later payment to that address adds no note to this one either.
    const later: IncomingRow = { ...fresh, txid: 'later', netAmount: 7000 };
    await again('bitcoin', { history: [later, other, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('+0.0005 BTC');
    expect(screen.getByTestId('passkey-send-done')).not.toHaveTextContent('Tea');
  });

  it('shows the note of a request made before the history, also after an answer that names no receive address', async () => {
    const { again } = await show('bitcoin');
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [old] });
    await again('bitcoin', { history: [old], unnamed: true });
    await again('bitcoin', { history: [fresh, old], receiveIndex: 1 });
    expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Tea');
  });
});

describe('the networks without an amount', () => {
  it('shows the Lightning address alone, with the sign of Lightning, and asks the Spark session for no invoice', async () => {
    await show('lightning');
    expect(code()).toBe(Lnurl.addressToPaymentLink(LIGHTNING));
    expect(screen.getByTestId('passkey-qr-mark')).toHaveAttribute('data-sign', 'lightning');
    expect(screen.queryByTestId('passkey-receive-amount')).toBeNull();
    await press('Copy');
    expect(writeText).toHaveBeenLastCalledWith(LIGHTNING);
    expect(mockReceive).not.toHaveBeenCalled();
  });

  it('offers no amount for Spark, whose address carries none', async () => {
    await show('spark');
    expect(screen.getByText(SPARK)).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-receive-amount')).toBeNull();
  });
});
