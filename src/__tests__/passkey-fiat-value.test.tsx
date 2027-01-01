jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn(), isCopying: false }) }));
jest.mock('@dfx.swiss/react-components', () => ({
  CopyButton: ({ onCopy }: { onCopy: () => void }) => (
    <button type="button" onClick={onCopy}>
      Copy
    </button>
  ),
}));
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => undefined }));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));
jest.mock('react-qr-code', () => ({ __esModule: true, default: () => <svg data-testid="qr" /> }));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  FIAT_VALUE_DEBOUNCE_MS,
  formatFiatValue,
  PRICES_NOT_CURRENT,
  reviewFiat,
  withPrepareFiat,
  type FiatValueAnswer,
  type SendFiat,
} from '../components/home/wallet/passkey-fiat-value';
import {
  PasskeySendPanel,
  type SendFees,
  type SendInput,
  type SendPayment,
  type SendProgress,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';
import { TEST_VALUE_HINT } from '../components/home/wallet/passkey-wallet-card';
import { FeatureFlags } from '../config/feature-flags';

// A valid regtest address: the panel checks the recipient against the wallet's network as it is entered.
const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const FEES: SendFees = { rates: { fast: 9, normal: 4, slow: 1 } };
const INPUT: SendInput = { destination: ADDR, amount: '15000', feeRate: 'normal' };
const FIAT = {
  chf: { amount: '10.88', fee: '0.10' },
  eur: { amount: '11.67', fee: '0.11' },
  sourceTime: '2026-12-11T12:00:00.000Z',
  stale: false,
  testValue: false,
};
const REVIEW: SendReview = { destination: ADDR, amount: 15000, fee: 141, feeRate: 4, change: 84859, fiat: FIAT };

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('the fiat value helpers', () => {
  it('formats a value as the wallet formats money, marked as an approximation', () => {
    expect(formatFiatValue('12.34', 'CHF', 'en-US')).toBe('≈ CHF 12.34');
    expect(formatFiatValue('1234.5', 'EUR', 'en-US')).toBe('≈ € 1,234.50');
    expect(formatFiatValue('0.00', 'USD', 'de-CH')).toBe('≈ $ 0.00');
  });

  it('reads the values of the display currency from fiat of the prepare answer', () => {
    expect(reviewFiat(FIAT, 'CHF')).toEqual({ amount: '10.88', fee: '0.10', testValue: false, stale: false });
    expect(reviewFiat({ ...FIAT, testValue: true }, 'EUR')).toEqual({
      amount: '11.67',
      fee: '0.11',
      testValue: true,
      stale: false,
    });
    // A price that is not current (DFXswiss/app#2106): wallet-api's `stale` of the oldest price.
    expect(reviewFiat({ ...FIAT, stale: true }, 'CHF')).toEqual({
      amount: '10.88',
      fee: '0.10',
      testValue: false,
      stale: true,
    });
    expect(reviewFiat(FIAT, 'USD')).toBeUndefined();
    expect(reviewFiat(undefined, 'EUR')).toBeUndefined();
  });

  it('adds fiat of the prepare answer to the review only when wallet-api sent it', () => {
    // 15 000 sats at CHF 10.88 is CHF 0.000725 per sat: 141 sats CHF 0.1023, sent as 0.10.
    const review = { amount: 15000, fee: 141 };
    expect(withPrepareFiat(review, { fiat: FIAT })).toEqual({ ...review, fiat: FIAT });
    expect(withPrepareFiat({ amount: '15000', fee: '141' }, { fiat: FIAT })).toEqual({
      amount: '15000',
      fee: '141',
      fiat: FIAT,
    });
    expect(withPrepareFiat(review, {})).toBe(review);
  });

  // SEC-277: the values shown are the verified sats at one price, or none.
  it('drops a currency whose fee value does not fit the verified sats at the price of its amount value', () => {
    const review = { amount: 15000, fee: 141 };
    // A fee of 141 sats valued CHF 0.01 (it is CHF 0.10), and EUR as wallet-api computes it.
    const understated = { ...FIAT, chf: { amount: '10.88', fee: '0.01' } };
    expect(withPrepareFiat(review, { fiat: understated }).fiat).toEqual({ ...FIAT, chf: undefined, eur: FIAT.eur });
    expect(reviewFiat(withPrepareFiat(review, { fiat: understated }).fiat, 'CHF')).toBeUndefined();
    expect(reviewFiat(withPrepareFiat(review, { fiat: understated }).fiat, 'EUR')).toEqual({
      amount: '11.67',
      fee: '0.11',
      testValue: false,
      stale: false,
    });
    // An amount valued far below the sats of the fee's value: both lines go.
    const amountLow = { ...FIAT, eur: { amount: '1.00', fee: '0.11' } };
    expect(withPrepareFiat(review, { fiat: amountLow }).fiat).not.toHaveProperty('eur');
    // The metadata of the prices stays.
    expect(withPrepareFiat(review, { fiat: amountLow }).fiat).toMatchObject({
      sourceTime: FIAT.sourceTime,
      stale: false,
      testValue: false,
    });
  });

  it('keeps values within the rounding of both to 2 decimals and drops them one cent beyond', () => {
    // 10 000 sats valued 7.25: the price per sat lies in [7.245, 7.255] ÷ 10 000, so 50 000 sats of fee are worth
    // 36.225 to 36.275; with the fee's own rounding 36.22 to 36.28 fit, 36.21 and 36.29 do not.
    const review = { amount: '10000', fee: '50000' };
    const fiat = (fee: string) => ({ ...FIAT, eur: undefined, chf: { amount: '7.25', fee } });
    for (const fee of ['36.22', '36.25', '36.28']) {
      expect(withPrepareFiat(review, { fiat: fiat(fee) }).fiat).toHaveProperty('chf', { amount: '7.25', fee });
    }
    for (const fee of ['36.21', '36.29']) {
      expect(withPrepareFiat(review, { fiat: fiat(fee) }).fiat).not.toHaveProperty('chf');
    }
    // An amount below one cent still names a price within its rounding: 100 sats at 0.00, 141 sats of fee at most 0.01.
    const tiny = { amount: 100, fee: 141 };
    expect(withPrepareFiat(tiny, { fiat: { ...FIAT, chf: { amount: '0.00', fee: '0.01' } } }).fiat).toHaveProperty(
      'chf',
    );
    expect(withPrepareFiat(tiny, { fiat: { ...FIAT, chf: { amount: '0.00', fee: '0.02' } } }).fiat).not.toHaveProperty(
      'chf',
    );
  });

  it.each<[string, unknown, { amount: number | string; fee: number | string }]>([
    ['a value that is no decimal', { amount: 'ten', fee: '0.10' }, { amount: 15000, fee: 141 }],
    ['a missing fee value', { amount: '10.88' }, { amount: 15000, fee: 141 }],
    ['a negative fee value', { amount: '10.88', fee: '-0.10' }, { amount: 15000, fee: 141 }],
    ['a negative amount value', { amount: '-10.88', fee: '0.10' }, { amount: 15000, fee: 141 }],
    ['a value that is no object', '10.88', { amount: 15000, fee: 141 }],
    ['an amount of no sats', { amount: '0.00', fee: '0.00' }, { amount: 0, fee: 141 }],
    ['sats that are no number', { amount: '10.88', fee: '0.10' }, { amount: 'max', fee: 141 }],
    ['a negative fee in sats', { amount: '10.88', fee: '0.00' }, { amount: 15000, fee: -1 }],
    // Values that are no plain decimal, although BigNumber would read a number that fits: the display reads them
    // differently (NaN, infinity) or wallet-api never writes them so.
    ['a hexadecimal fraction', { amount: '10.88', fee: '0x1.8' }, { amount: 15000, fee: 2069 }],
    ['a hexadecimal value', { amount: '10.88', fee: '0x10' }, { amount: 15000, fee: 22059 }],
    ['a signed hexadecimal value', { amount: '10.88', fee: '+0x10' }, { amount: 15000, fee: 22059 }],
    ['an exponent beyond the range of a number', { amount: '1e400', fee: '1e400' }, { amount: 15000, fee: 15000 }],
    ['an exponent', { amount: '10.88', fee: '1e1' }, { amount: 15000, fee: 13787 }],
    ['a plus sign', { amount: '+10.88', fee: '0.10' }, { amount: 15000, fee: 141 }],
    ['blanks around the value', { amount: ' 10.88 ', fee: '0.10' }, { amount: 15000, fee: 141 }],
    // Values that fit the sats but are not wallet-api's form `${units}.${cents}` with exactly 2 decimals: the display
    // rounds to 2 decimals, so a third decimal is a value the bound checked and the review would not show.
    ['3 decimals', { amount: '10.880', fee: '0.10' }, { amount: 15000, fee: 141 }],
    ['4 decimals in the fee value', { amount: '10.88', fee: '0.1023' }, { amount: 15000, fee: 141 }],
    ['1 decimal', { amount: '10.9', fee: '0.10' }, { amount: 15000, fee: 141 }],
    ['no decimals', { amount: '11', fee: '0.10' }, { amount: 15000, fee: 141 }],
    ['a point without decimals', { amount: '11.', fee: '0.10' }, { amount: 15000, fee: 141 }],
    ['a point without units', { amount: '10.88', fee: '.10' }, { amount: 15000, fee: 141 }],
    ['a leading zero', { amount: '010.88', fee: '0.10' }, { amount: 15000, fee: 141 }],
    // 14 digits can lose the cent in Number: 99999999999999.01 would show 99,999,999,999,999.02.
    ['14 digits before the point', { amount: '99999999999999.01', fee: '0.00' }, { amount: 15000, fee: 0 }],
    // The probes of the review of #2028: each pair fits the sats within the bound, but shows a pair of 2 decimals that
    // the bound drops (CHF 0.00 | CHF 0.02 for 100 / 141 sats; a fee of 0.11 for 141 sats at CHF 10.88 per 15 000).
    ['the probe 0.0049 / 0.0189', { amount: '0.0049', fee: '0.0189' }, { amount: 100, fee: 141 }],
    ['the probe 10.88 / 0.1073', { amount: '10.88', fee: '0.1073' }, { amount: 15000, fee: 141 }],
    ['the probe 7.2549 / 36.3045', { amount: '7.2549', fee: '36.3045' }, { amount: 10000, fee: 50000 }],
    // 15 digits lose the cent in Number: 900000000000000.49 would show ...000.50, 999999999999999.99 1,000,…,000.00.
    ['the probe 900000000000000.49', { amount: '900000000000000.49', fee: '0.00' }, { amount: 15000, fee: 0 }],
    ['the probe 999999999999999.99', { amount: '999999999999999.99', fee: '0.00' }, { amount: 15000, fee: 0 }],
  ])('drops a currency with %s', (_case, chf, review) => {
    const fiat = { ...FIAT, eur: undefined, chf } as unknown as typeof FIAT;
    expect(withPrepareFiat(review, { fiat }).fiat).not.toHaveProperty('chf');
  });

  it('shows a kept pair exactly as the bound checked it, up to 13 digits before the point', () => {
    const shown = (amount: string, fee: string, review: { amount: number; fee: number }) => {
      const kept = reviewFiat(withPrepareFiat(review, { fiat: { ...FIAT, chf: { amount, fee } } }).fiat, 'CHF');
      return kept && [formatFiatValue(kept.amount, 'CHF', 'en-US'), formatFiatValue(kept.fee, 'CHF', 'en-US')];
    };
    // The two-decimal neighbours of the probes that fit the sats show exactly as sent.
    expect(shown('0.00', '0.01', { amount: 100, fee: 141 })).toEqual(['≈ CHF 0.00', '≈ CHF 0.01']);
    expect(shown('10.88', '0.10', { amount: 15000, fee: 141 })).toEqual(['≈ CHF 10.88', '≈ CHF 0.10']);
    expect(shown('7.25', '36.25', { amount: 10000, fee: 50000 })).toEqual(['≈ CHF 7.25', '≈ CHF 36.25']);
    // The limit: 13 digits before the point.
    expect(shown('9999999999999.99', '0.00', { amount: 15000, fee: 0 })).toEqual([
      '≈ CHF 9,999,999,999,999.99',
      '≈ CHF 0.00',
    ]);
    // Every cent of the largest units the bound accepts, and of both sides of the last power of two below them (2^43),
    // reads back to the same cent through Number: the display can show no other decimal than the one checked.
    for (const units of ['9999999999999', '8796093022208', '8796093022207']) {
      for (let cent = 0; cent < 100; cent++) {
        const value = `${units}.${String(cent).padStart(2, '0')}`;
        expect(shown(value, '0.00', { amount: 15000, fee: 0 })?.[0]).toBe(
          `≈ CHF ${Number(units).toLocaleString('en-US')}.${String(cent).padStart(2, '0')}`,
        );
      }
    }
  });

  // SEC-277: only the known keys of the answer, each as its own property.
  it('ignores a key __proto__ of the answer and shows no value it carries', () => {
    const review = { amount: 15000, fee: 141 };
    // JSON.parse makes __proto__ an own key of the answer, as response.json() does. Its value is a pair that fits the
    // verified sats, with a currency inside that was never checked.
    const fiat = JSON.parse(
      `{"sourceTime":"${FIAT.sourceTime}","stale":false,"testValue":false,` +
        '"__proto__":{"amount":"10.88","fee":"0.10","eur":{"amount":"99.99","fee":"0.01"}}}',
    ) as typeof FIAT;
    expect(Object.prototype.hasOwnProperty.call(fiat, '__proto__')).toBe(true);
    const kept = withPrepareFiat(review, { fiat }).fiat;
    expect(Object.getPrototypeOf(kept)).toBe(Object.prototype);
    expect(kept).toEqual({ sourceTime: FIAT.sourceTime, stale: false, testValue: false });
    expect(reviewFiat(kept, 'CHF')).toBeUndefined();
    expect(reviewFiat(kept, 'EUR')).toBeUndefined();
  });

  it.each(['constructor', 'toString'])('ignores a key %s of the answer', (key) => {
    const review = { amount: 15000, fee: 141 };
    const fiat = JSON.parse(JSON.stringify({ ...FIAT, [key]: { amount: '10.88', fee: '0.10' } })) as typeof FIAT;
    const kept = withPrepareFiat(review, { fiat }).fiat;
    expect(kept).toEqual(FIAT);
    expect(Object.prototype.hasOwnProperty.call(kept, key)).toBe(false);
    expect(reviewFiat(kept, 'CHF')).toEqual({ amount: '10.88', fee: '0.10', testValue: false, stale: false });
  });

  it('ignores a key of the answer that is no known currency and no metadata', () => {
    const review = { amount: 15000, fee: 141 };
    const fiat = { ...FIAT, gbp: { amount: '9.40', fee: '0.09' } } as unknown as typeof FIAT;
    expect(withPrepareFiat(review, { fiat }).fiat).toEqual(FIAT);
  });

  it('reads the currency and the test-value mark only as own properties of fiat', () => {
    const inherited = Object.create({ chf: { amount: '99.99', fee: '0.01' }, testValue: true }) as typeof FIAT;
    expect(reviewFiat(inherited, 'CHF')).toBeUndefined();
    const ownChf = Object.assign(Object.create({ testValue: true }), { chf: FIAT.chf }) as typeof FIAT;
    expect(reviewFiat(ownChf, 'CHF')).toEqual({ amount: '10.88', fee: '0.10', testValue: false, stale: false });
  });
});

describe('fiat values in the send flow', () => {
  // The cases type the amount in sats, the position of the switch walletBtcAmount off, and see three fee options; the
  // last cases switch walletBtcAmount and walletCustomFee on themselves. The fee choice is the one of the switch
  // walletUltraFee off (Normal preselected). walletFiatAmount stays off here: the fiat entry has its own cases
  // (passkey-fiat-amount.test.tsx).
  const switches = {
    btc: FeatureFlags.walletBtcAmount,
    custom: FeatureFlags.walletCustomFee,
    ultra: FeatureFlags.walletUltraFee,
    fiatAmount: FeatureFlags.walletFiatAmount,
  };
  beforeEach(() => {
    jest.useFakeTimers();
    FeatureFlags.walletBtcAmount = false;
    FeatureFlags.walletCustomFee = false;
    FeatureFlags.walletUltraFee = false;
    FeatureFlags.walletFiatAmount = false;
  });

  afterEach(() => {
    jest.useRealTimers();
    FeatureFlags.walletBtcAmount = switches.btc;
    FeatureFlags.walletCustomFee = switches.custom;
    FeatureFlags.walletUltraFee = switches.ultra;
    FeatureFlags.walletFiatAmount = switches.fiatAmount;
  });

  async function renderPanel(fiat: SendFiat | undefined, send: SendPayment = jest.fn(), progress?: SendProgress) {
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        fiat={fiat}
        progress={progress}
      />,
    );
    await act(async () => undefined);
    return view;
  }

  function enterAddress(): void {
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    const dialog = screen.getByRole('dialog', { name: 'Enter address' });
    fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: ADDR } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
  }

  function typeAmount(value: string): void {
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value } });
  }

  async function wait(ms: number): Promise<void> {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
  }

  it('shows the value of a valid amount below the field, asked once after the typing stopped', async () => {
    const load = jest.fn(async (): Promise<FiatValueAnswer> => ({ value: '10.88' }));
    await renderPanel({ currency: 'CHF', load, blockchain: 'Bitcoin' });
    enterAddress();
    typeAmount('1');
    await wait(100);
    typeAmount('15');
    await wait(100);
    typeAmount('15000');
    await wait(FIAT_VALUE_DEBOUNCE_MS - 1);
    expect(load).not.toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-amount-fiat')).not.toBeInTheDocument();
    await wait(1);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('15000', 'chf', 'Bitcoin');
    expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ CHF 10.88');
    expect(screen.queryByTestId('passkey-amount-fiat-test')).not.toBeInTheDocument();

    // A new amount hides the value of the old one at once.
    typeAmount('150000');
    expect(screen.queryByTestId('passkey-amount-fiat')).not.toBeInTheDocument();
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).toHaveBeenLastCalledWith('150000', 'chf', 'Bitcoin');
  });

  it("names the wallet's blockchain to wallet-api and marks a test value as the wallet card does", async () => {
    const load = jest.fn(async (): Promise<FiatValueAnswer> => ({ value: '10.88', testValue: true }));
    await renderPanel({ currency: 'CHF', load, blockchain: 'BitcoinRegtest' });
    enterAddress();
    typeAmount('15000');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).toHaveBeenCalledWith('15000', 'chf', 'BitcoinRegtest');
    expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ CHF 10.88');
    expect(screen.getByTestId('passkey-amount-fiat-test')).toHaveTextContent(TEST_VALUE_HINT);
  });

  it('marks a value whose price wallet-api calls stale as not current, and a fresh one not (DFXswiss/app#2106)', async () => {
    const load = jest.fn(async (sats: string): Promise<FiatValueAnswer> => ({
      value: '10.88',
      stale: sats === '15000',
    }));
    await renderPanel({ currency: 'CHF', load, blockchain: 'Bitcoin' });
    enterAddress();
    typeAmount('15000');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ CHF 10.88');
    expect(screen.getByTestId('passkey-amount-fiat-stale')).toHaveTextContent(PRICES_NOT_CURRENT);

    typeAmount('16000');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ CHF 10.88');
    expect(screen.queryByTestId('passkey-amount-fiat-stale')).not.toBeInTheDocument();
  });

  it('asks without a blockchain when the page names none', async () => {
    const load = jest.fn(async (): Promise<FiatValueAnswer> => ({ value: '1.00' }));
    await renderPanel({ currency: 'USD', load });
    enterAddress();
    typeAmount('15000');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load.mock.calls).toEqual([['15000', 'usd', undefined]]);
  });

  it('drops the answer of an older amount', async () => {
    const answers: Array<ReturnType<typeof deferred<FiatValueAnswer>>> = [];
    const load = jest.fn(() => {
      const answer = deferred<FiatValueAnswer>();
      answers.push(answer);
      return answer.promise;
    });
    await renderPanel({ currency: 'EUR', load, blockchain: 'Bitcoin' });
    enterAddress();
    typeAmount('100');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    typeAmount('200');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load.mock.calls).toEqual([
      ['100', 'eur', 'Bitcoin'],
      ['200', 'eur', 'Bitcoin'],
    ]);
    await act(async () => answers[0].resolve({ value: '0.07' }));
    expect(screen.queryByTestId('passkey-amount-fiat')).not.toBeInTheDocument();
    await act(async () => answers[1].resolve({ value: '0.15' }));
    expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ € 0.15');

    // An older answer that arrives after the newer one never replaces it.
    typeAmount('300');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    typeAmount('400');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    await act(async () => answers[3].resolve({ value: '0.30' }));
    expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ € 0.30');
    await act(async () => answers[2].resolve({ value: '0.22' }));
    expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ € 0.30');
  });

  // `live` is the live version: wallet-api's events raise it, at most every 250 ms.
  describe('with live versions', () => {
    const later = (ms: number, value: () => string) =>
      jest.fn(() => {
        const answer = { value: value() };
        return new Promise<FiatValueAnswer>((resolve) => setTimeout(() => resolve(answer), ms));
      });
    async function open(load: SendFiat['load']) {
      const tree = (live: number) => (
        <PasskeySendPanel
          live={live}
          loadFees={async () => FEES}
          send={jest.fn()}
          onDone={jest.fn()}
          network="regtest"
          fiat={{ currency: 'CHF', load }}
        />
      );
      const { rerender } = render(tree(0));
      await act(async () => undefined);
      enterAddress();
      return (live: number) => act(async () => rerender(tree(live)));
    }

    // Events every 260 ms, answers after 350 ms: a newer request is always on its way when an answer arrives.
    it('shows the value and moves it on while events never rest', async () => {
      let asked = 0;
      const load = later(350, () => `${(asked += 1)}.00`);
      const next = await open(load);
      typeAmount('15000');
      const shown: (string | undefined)[] = [];
      for (let live = 1; live <= 6; live += 1) {
        await wait(260);
        await next(live);
        shown.push(/\d+\.\d+/.exec(screen.queryByTestId('passkey-amount-fiat')?.textContent ?? '')?.[0]);
      }
      // Asked first 300 ms after the typing, not 300 ms after the last event.
      expect(shown).toEqual([undefined, undefined, '1.00', '2.00', '3.00', '4.00']);
    });

    it('shows no answer that a later one overtook', async () => {
      const answers: ReturnType<typeof deferred<FiatValueAnswer>>[] = [];
      const next = await open(() => {
        const answer = deferred<FiatValueAnswer>();
        answers.push(answer);
        return answer.promise;
      });
      typeAmount('15000');
      await wait(FIAT_VALUE_DEBOUNCE_MS);
      await next(1);
      await act(async () => answers[1].resolve({ value: '12.00' }));
      await act(async () => answers[0].resolve({ value: '10.88' }));
      expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ CHF 12.00');
      await next(2);
      await act(async () => answers[2].reject(new Error('PricesNotSynced')));
      expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ CHF 12.00');
    });

    it('asks nothing while no amount stands in the field', async () => {
      const load = later(0, () => '1.00');
      const next = await open(load);
      await next(1);
      await wait(FIAT_VALUE_DEBOUNCE_MS);
      expect(load).not.toHaveBeenCalled();
    });
  });

  it('shows nothing and asks nothing for an empty or invalid amount, for Send everything, or after a failure', async () => {
    const load = jest.fn(async (sats: string): Promise<FiatValueAnswer> => {
      throw sats === '99999999999999999'
        ? Object.assign(new Error('SatsInvalid'), { statusCode: 400, code: 'SatsInvalid' })
        : Object.assign(new Error('PricesNotSynced'), { statusCode: 503, code: 'PricesNotSynced' });
    });
    await renderPanel({ currency: 'USD', load });
    enterAddress();
    for (const value of ['', '1.5', 'abc']) {
      typeAmount(value);
      await wait(FIAT_VALUE_DEBOUNCE_MS);
    }
    expect(load).not.toHaveBeenCalled();
    // More than 21 million BTC is still whole sats: wallet-api decides that it values no such amount, and its
    // refusal shows nothing.
    typeAmount('99999999999999999');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).toHaveBeenLastCalledWith('99999999999999999', 'usd', undefined);
    expect(screen.queryByTestId('passkey-amount-fiat')).not.toBeInTheDocument();
    // Leading zeros are no other amount: the whole sats of the text are asked.
    typeAmount('015');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).toHaveBeenLastCalledWith('15', 'usd', undefined);
    typeAmount('15000');
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).toHaveBeenCalledWith('15000', 'usd', undefined);
    expect(screen.queryByTestId('passkey-amount-fiat')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows nothing for an answer without a decimal value', async () => {
    const answers: unknown[] = [undefined, [{ time: 1, price: 2 }], { value: 12.34 }];
    const load = jest.fn(async () => answers.shift() as FiatValueAnswer);
    await renderPanel({ currency: 'CHF', load });
    enterAddress();
    for (const value of ['1', '2', '3']) {
      typeAmount(value);
      await wait(FIAT_VALUE_DEBOUNCE_MS);
    }
    expect(load).toHaveBeenCalledTimes(3);
    expect(screen.queryByTestId('passkey-amount-fiat')).not.toBeInTheDocument();
  });

  it('shows nothing without the switch', async () => {
    await renderPanel(undefined);
    enterAddress();
    typeAmount('15000');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(screen.queryByTestId('passkey-amount-fiat')).not.toBeInTheDocument();
  });

  it('cancels a pending request when the page goes away', async () => {
    const load = jest.fn(async (): Promise<FiatValueAnswer> => ({ value: '1.00' }));
    const view = await renderPanel({ currency: 'CHF', load });
    enterAddress();
    typeAmount('15000');
    view.unmount();
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).not.toHaveBeenCalled();
  });

  it('shows the values of the amount and the fee on Check the payment, in the display currency', async () => {
    const send: SendPayment = (_input, confirm) => confirm(REVIEW).then(() => ({ txid: 'a'.repeat(64) }));
    const load = jest.fn(async () => ({ value: '11.67' }));
    await renderPanel({ currency: 'EUR', load }, send);
    enterAddress();
    typeAmount('15000');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    });
    expect(screen.getByTestId('passkey-review-fiat')).toHaveTextContent('≈ € 11.67');
    expect(screen.queryByTestId('passkey-review-fiat-test')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-review-fee-fiat')).toHaveTextContent('≈ € 0.11');
    expect(screen.getByText('141 sats')).toBeInTheDocument();
    // The values on Check the payment are those of the prepare answer: the value route is asked only on the amount step.
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).not.toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-amount-fiat')).not.toBeInTheDocument();
  });

  it('shows no fiat on Check the payment without values for the display currency or without the switch', async () => {
    const send: SendPayment = (_input, confirm) => confirm(REVIEW).then(() => ({ txid: 'a'.repeat(64) }));
    const view = await renderPanel({ currency: 'USD' }, send);
    enterAddress();
    typeAmount('15000');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    });
    expect(screen.getByText('141 sats')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-review-fiat')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-review-fee-fiat')).not.toBeInTheDocument();
    view.unmount();

    await renderPanel(undefined, send);
    enterAddress();
    typeAmount('15000');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    });
    expect(screen.getByText('141 sats')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-review-fiat')).not.toBeInTheDocument();
  });

  it('marks the values of a test network on Check the payment and Payment sent as the wallet card does', async () => {
    const testReview: SendReview = { ...REVIEW, fiat: { ...FIAT, testValue: true } };
    const send: SendPayment = (_input, confirm) => confirm(testReview).then(() => ({ txid: 'a'.repeat(64) }));
    const view = await renderPanel({ currency: 'CHF', blockchain: 'BitcoinRegtest' }, send);
    enterAddress();
    typeAmount('15000');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    });
    expect(screen.getByTestId('passkey-review-fiat')).toHaveTextContent('≈ CHF 10.88');
    expect(screen.getByTestId('passkey-review-fiat-test')).toHaveTextContent(TEST_VALUE_HINT);
    view.unmount();

    const done: SendProgress = { status: 'done', input: INPUT, review: testReview, result: { txid: 'b'.repeat(64) } };
    await renderPanel({ currency: 'CHF' }, jest.fn(), done);
    expect(screen.getByTestId('passkey-send-done-fiat-test')).toHaveTextContent(TEST_VALUE_HINT);
  });

  it('marks the values of a stale price on Check the payment and Payment sent as not current (DFXswiss/app#2106)', async () => {
    const staleReview: SendReview = { ...REVIEW, fiat: { ...FIAT, stale: true } };
    const send: SendPayment = (_input, confirm) => confirm(staleReview).then(() => ({ txid: 'a'.repeat(64) }));
    const view = await renderPanel({ currency: 'CHF' }, send);
    enterAddress();
    typeAmount('15000');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    });
    expect(screen.getByTestId('passkey-review-fiat')).toHaveTextContent('≈ CHF 10.88');
    expect(screen.getByTestId('passkey-review-fiat-stale')).toHaveTextContent(PRICES_NOT_CURRENT);
    expect(screen.getByTestId('passkey-review-fee-fiat')).toHaveTextContent('≈ CHF 0.10');
    expect(screen.getByTestId('passkey-review-fee-fiat-stale')).toHaveTextContent(PRICES_NOT_CURRENT);
    view.unmount();

    const done: SendProgress = { status: 'done', input: INPUT, review: staleReview, result: { txid: 'b'.repeat(64) } };
    const doneView = await renderPanel({ currency: 'CHF' }, jest.fn(), done);
    expect(screen.getByTestId('passkey-send-done-fiat')).toHaveTextContent('≈ CHF 10.88');
    expect(screen.getByTestId('passkey-send-done-fiat-stale')).toHaveTextContent(PRICES_NOT_CURRENT);
    doneView.unmount();

    // A current price carries no mark on either screen.
    const freshDone: SendProgress = { status: 'done', input: INPUT, review: REVIEW, result: { txid: 'c'.repeat(64) } };
    await renderPanel({ currency: 'CHF' }, jest.fn(), freshDone);
    expect(screen.getByTestId('passkey-send-done-fiat')).toHaveTextContent('≈ CHF 10.88');
    expect(screen.queryByTestId('passkey-send-done-fiat-stale')).not.toBeInTheDocument();
  });

  it('shows the value of the amount on Payment sent, and none without the switch', async () => {
    const done: SendProgress = { status: 'done', input: INPUT, review: REVIEW, result: { txid: 'b'.repeat(64) } };
    const view = await renderPanel({ currency: 'CHF' }, jest.fn(), done);
    expect(screen.getByText('Payment sent')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-send-done-fiat')).toHaveTextContent('≈ CHF 10.88');
    expect(screen.queryByTestId('passkey-send-done-fiat-test')).not.toBeInTheDocument();
    view.unmount();

    await renderPanel(undefined, jest.fn(), done);
    expect(screen.getByText('Payment sent')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-send-done-fiat')).not.toBeInTheDocument();
  });

  it('values an amount typed in BTC by its whole sats, the same in sats, and shows the review in BTC', async () => {
    FeatureFlags.walletBtcAmount = true;
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>((_input, confirm) =>
      confirm(REVIEW).then(() => ({ txid: 'a'.repeat(64) })),
    );
    const load = jest.fn(async (): Promise<FiatValueAnswer> => ({ value: '10.88' }));
    await renderPanel({ currency: 'CHF', load, blockchain: 'Bitcoin' }, send);
    enterAddress();
    fireEvent.change(screen.getByLabelText('Amount (BTC)'), { target: { value: '0.00015' } });
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).toHaveBeenLastCalledWith('15000', 'chf', 'Bitcoin');
    expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ CHF 10.88');

    // The unit button converts the text; the sats and with them the value stay the same.
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('15000');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load.mock.calls.every(([sats]) => sats === '15000')).toBe(true);
    expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ CHF 10.88');
    fireEvent.click(screen.getByRole('button', { name: 'sats, switch to BTC' }));
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('≈ CHF 10.88');

    // A value that is no amount in BTC (more than 8 decimals) has no sats and so no value.
    fireEvent.change(screen.getByLabelText('Amount (BTC)'), { target: { value: '0.000150001' } });
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(screen.queryByTestId('passkey-amount-fiat')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount (BTC)'), { target: { value: '0.00015' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ amount: '15000', unit: 'btc' }), expect.any(Function));
    expect(screen.getByText('0.00015 BTC')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-review-fiat')).toHaveTextContent('≈ CHF 10.88');
    expect(screen.getByTestId('passkey-review-fee-fiat')).toHaveTextContent('≈ CHF 0.10');
  });

  it('shows the values of the payment wallet-api prepared at an applied custom fee rate', async () => {
    FeatureFlags.walletCustomFee = true;
    const custom: SendReview = {
      ...REVIEW,
      fee: 1692,
      feeRate: 12,
      change: 83308,
      fiat: { ...FIAT, chf: { amount: '10.88', fee: '1.23' } },
    };
    const reviews = [REVIEW, custom];
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (_input, confirm) => {
      const accepted = await confirm(reviews.shift() as SendReview);
      return accepted ? { txid: 'a'.repeat(64) } : new Promise(() => undefined);
    });
    await renderPanel({ currency: 'CHF', load: async () => ({ value: '10.88' }) }, send);
    enterAddress();
    typeAmount('15000');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    });
    expect(screen.getByTestId('passkey-review-fee-fiat')).toHaveTextContent('≈ CHF 0.10');

    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '12' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    });
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ amount: '15000', feeRate: { custom: 12 } }),
      expect.any(Function),
    );
    expect(screen.getByText('1692 sats')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-review-fiat')).toHaveTextContent('≈ CHF 10.88');
    expect(screen.getByTestId('passkey-review-fee-fiat')).toHaveTextContent('≈ CHF 1.23');
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
  });
});
