// Asking for an amount on Receive in the glass design (passkey-receive-ask.tsx, passkey-receive-amount.tsx) and the
// payment that then comes in: On-Chain the payment link of the amount, over Lightning the invoice of the Spark session,
// nothing for Spark. The codes are the real ones, read back with the sign of the network over their middle.
const mockSpark = jest.fn();
const mockStatusText = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ locale: 'en-US', translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../components/home/wallet/passkey-spark', () => ({
  usePasskeySpark: () => mockSpark(),
  sparkStatusText: () => mockStatusText(),
  PasskeySparkBalance: () => null,
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import jsQR from 'jsqr';
import type { ReactNode } from 'react';
import { PASSKEY_ERROR_FALLBACK } from '../components/home/wallet/passkey-error-text';
import { PRICES_NOT_CURRENT, type SendFiat } from '../components/home/wallet/passkey-fiat-value';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { PasskeyNetworkReceive, type NetworkSources } from '../components/home/wallet/passkey-network-receive';
import PasskeyQrMark, { type QrSign } from '../components/home/wallet/passkey-qr-mark';
import { PAYMENT_INCOMING, type IncomingRow } from '../components/home/wallet/passkey-receive-ask';
import { bitcoinPaymentLink } from '../components/home/wallet/passkey-receive-request';
import { preloadSendGlass } from '../components/home/wallet/passkey-send-views';
import {
  SPARK_RECEIVE_EXPIRED,
  SPARK_RECEIVE_PAID,
  SPARK_RECEIVE_TEXTS,
} from '../components/home/wallet/passkey-spark-receive';
import { TEST_VALUE_HINT } from '../components/home/wallet/passkey-wallet-card';
import { markedCode, QrBasic } from '../components/payment/qr-code';
import { Lnurl } from '../util/lnurl';

const BITCOIN = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const SPARK = `spark1${'p'.repeat(62)}`;
const LIGHTNING = 'satoshi@example.org';
const INVOICE = `lnbc50u1p${'q9x8gf2tvdw0s3jn54khce6mua7l'.repeat(9)}`;

const receive = jest.fn();
const resetReceive = jest.fn();
const writeText = jest.fn();
const share = jest.fn();

function session(receiving: object): void {
  mockSpark.mockReturnValue({ status: 'open', wallet: { receiving, receive, resetReceive } });
}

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
    onDone?: () => void;
  } = {},
): ReactNode {
  const sources: NetworkSources = {
    bitcoinLabel: 'Bitcoin Onchain',
    bitcoin: {
      read: patch.read ?? (() => BITCOIN),
      receiveIndex: 0,
      reading: false,
      history: patch.history,
      complete: patch.complete,
      historyComplete: patch.historyComplete,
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

beforeAll(preloadSendGlass);

beforeEach(() => {
  receive.mockReset().mockResolvedValue(undefined);
  resetReceive.mockReset();
  mockStatusText.mockReset().mockReturnValue(undefined);
  mockSpark.mockReset().mockReturnValue(undefined);
  writeText.mockReset().mockResolvedValue(undefined);
  share.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
});
afterAll(() => Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }));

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
    ['lightning', INVOICE],
    ['lightning', `${INVOICE}${INVOICE}`],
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
    await ask('0.0005', '  Tea  ');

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
    expect(receive).not.toHaveBeenCalled();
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
  const old: IncomingRow = { txid: 'old', netAmount: 1000, confirmed: true, direction: 'incoming' };
  const sent: IncomingRow = { txid: 'sent', netAmount: -500, confirmed: false, direction: 'outgoing' };
  const fresh: IncomingRow = { txid: 'fresh', netAmount: 50000, confirmed: false, direction: 'incoming' };

  it('takes the place of the code, first on its way, then received, and leads back with Done', async () => {
    const onDone = jest.fn();
    const { again } = await show('bitcoin', { history: [old], onDone });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [sent, old], onDone });
    expect(screen.queryByTestId('passkey-send-done')).toBeNull();

    await again('bitcoin', { history: [fresh, sent, old], onDone });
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

    await again('bitcoin', { history: [{ ...fresh, confirmed: true }, sent, old], onDone });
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

  it('shows the note of the request only with a payment of the asked amount', async () => {
    const { again } = await show('bitcoin', { history: [old] });
    await ask('0.0005', 'Tea');
    await again('bitcoin', { history: [{ ...fresh, netAmount: 49999 }, old] });
    const done = screen.getByTestId('passkey-send-done');
    expect(done).toHaveTextContent('+0.00049999 BTC');
    expect(done).not.toHaveTextContent('Tea');
  });
});

describe('Lightning with an amount', () => {
  const answer = (patch: object = {}) => ({
    status: 'ready',
    request: { method: 'bolt11' },
    paymentRequest: INVOICE,
    paid: false,
    expired: false,
    receive: { amountSats: 50000 },
    ...patch,
  });

  it.each([
    ['without a Spark session', undefined, undefined],
    ['while the session is not there', { status: 'unavailable' }, undefined],
    ['while the session does not run', 'open', 'paused'],
  ])('keeps the address alone %s', async (_name, spark, status) => {
    if (spark === 'open') session({ status: 'idle' });
    else mockSpark.mockReturnValue(spark);
    mockStatusText.mockReturnValue(status);
    await show('lightning');
    expect(code()).toBe(Lnurl.addressToPaymentLink(LIGHTNING));
    expect(screen.queryByTestId('passkey-receive-amount')).toBeNull();
  });

  it('asks the session for the invoice once and shows only its answer', async () => {
    session({ status: 'idle' });
    const { again } = await show('lightning');
    await ask('0.0005', 'Tea');
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledWith('bolt11', 50000, 'Tea');
    const waiting = () => expect(screen.getByText(SPARK_RECEIVE_TEXTS.bolt11.pending)).toBeInTheDocument();
    waiting();
    // The row stays the same one while the code gives way to the waiting line, and keeps the focus.
    expect(screen.getByRole('button', { name: 'Change amount' })).toHaveFocus();
    session({ status: 'pending', request: { method: 'bolt11' } });
    await again('lightning');
    waiting();
    // The answer to another request of the session is not this invoice.
    session(answer({ request: { method: 'sparkAddress' }, paymentRequest: SPARK }));
    await again('lightning');
    waiting();

    session(answer());
    await again('lightning');
    expect(code()).toBe(INVOICE);
    expect(screen.getByTestId('passkey-receive-asked')).toHaveTextContent('0.0005 BTCTea');
    await press('Copy');
    expect(writeText).toHaveBeenLastCalledWith(INVOICE);

    await press('Change amount');
    await press('Remove');
    expect(resetReceive).toHaveBeenCalledTimes(1);
    expect(code()).toBe(Lnurl.addressToPaymentLink(LIGHTNING));
  });

  it('says why the invoice failed, and asks again only where wallet-api allows it', async () => {
    session({ status: 'idle' });
    const { again } = await show('lightning');
    await ask('0.0005');
    session({ status: 'failed', request: { method: 'bolt11' }, userMessage: 'Too much for now.' });
    await again('lightning');
    expect(screen.getByRole('alert')).toHaveTextContent('Too much for now.');
    await press('Try again');
    expect(receive).toHaveBeenCalledTimes(2);
    expect(receive).toHaveBeenLastCalledWith('bolt11', 50000, undefined);
    session({ status: 'failed', request: { method: 'bolt11' }, retryable: false });
    await again('lightning');
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_FALLBACK);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it.each([
    ['has expired', { expired: true }, SPARK_RECEIVE_EXPIRED],
    ['is followed no more', { followErrorCode: 'SessionInvalid' }, PASSKEY_ERROR_FALLBACK],
  ])('offers a new invoice once this one %s', async (_name, patch, text) => {
    session({ status: 'idle' });
    const { again } = await show('lightning');
    await ask('0.0005');
    session(answer(patch));
    await again('lightning');
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    expect(screen.queryByTestId('passkey-receive-qr')).toBeNull();
    await press('New invoice');
    expect(receive).toHaveBeenCalledTimes(2);
  });

  it.each([
    [50000, '+0.0005 BTC'],
    [null, '+0.0004 BTC'],
  ])('shows the paid invoice with the amount of wallet-api (%s), else the asked one', async (amountSats, text) => {
    const onDone = jest.fn();
    session({ status: 'idle' });
    const { again } = await show('lightning', { onDone });
    await ask('0.0004');
    session(answer({ paid: true, receive: { amountSats } }));
    await again('lightning', { onDone });
    const done = screen.getByTestId('passkey-send-done');
    expect(done).toHaveTextContent(SPARK_RECEIVE_PAID);
    expect(done).toHaveTextContent(text);
    expect(done).toHaveTextContent('Lightning');
    await press('Done');
    expect(resetReceive).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

it('offers no amount for Spark, whose address carries none', async () => {
  session({ status: 'idle' });
  await show('spark');
  expect(screen.getByText(SPARK)).toBeInTheDocument();
  expect(screen.queryByTestId('passkey-receive-amount')).toBeNull();
});
