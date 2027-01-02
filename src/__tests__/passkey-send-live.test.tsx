// CONTRIBUTING.md, hard rule on events: a send that is open reads nothing of wallet-api only once. A view that gives the
// send panel the live version of wallet-api's events (`live`, passkey-live.ts) has the fees, the prices of one bitcoin,
// the value of the typed amount and the display currency follow each version while the form shows. A payment that is
// prepared is left alone: its review keeps the fees and the currency it was prepared with, unless the view asks for the
// newest estimates there as well (`estimatesInReview`: the send of the desk and of a device account,
// passkey-fee-option.test.tsx). Without `live` the panel reads once.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn(), isCopying: false }) }));
jest.mock('../components/payment/qr-code', () => ({ QrBasic: () => null }));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));

jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => undefined }));

import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { SATS_PER_BTC, useBtcPrices } from '../components/home/wallet/passkey-fiat-amount';
import {
  FIAT_VALUE_DEBOUNCE_MS,
  useFiatValue,
  type FiatValueAnswer,
  type SendFiat,
} from '../components/home/wallet/passkey-fiat-value';
import { LOST_LIVE_EVENT, publishLiveVersion } from '../components/home/wallet/passkey-live';
import type { WalletCurrency } from '../components/home/wallet/passkey-price';
import {
  PasskeySendPanel,
  type SendFees,
  type SendPayment,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';
import { FeatureFlags } from '../config/feature-flags';

const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const FEES: SendFees = { rates: { fast: 9, normal: 4, slow: 1 } };
const LATER: SendFees = { rates: { fast: 31, normal: 22, slow: 13 } };
const REVIEW: SendReview = { destination: ADDR, amount: 15000, fee: 141, feeRate: 4, change: 84859 };
const flags = { ...FeatureFlags };

// What is logged as a defect of the event path: the one sentence, without any data of the wallet.
let log: jest.SpyInstance;
const lost = () => log.mock.calls.filter(([text]) => text === LOST_LIVE_EVENT);

beforeEach(() => {
  log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  publishLiveVersion();
  FeatureFlags.walletBtcAmount = true;
  FeatureFlags.walletFiatValues = true;
  FeatureFlags.walletFiatAmount = true;
  FeatureFlags.walletCustomFee = false;
  FeatureFlags.walletUltraFee = false;
});
afterEach(() => {
  jest.useRealTimers();
  log.mockRestore();
  Object.assign(FeatureFlags, flags);
});

const settle = () => act(async () => undefined);

describe('the prices of one bitcoin on a change wallet-api reports', () => {
  // The value route with the price of the moment; `price` changes between two reads.
  function route(price: { value: string }) {
    return jest.fn(async (): Promise<FiatValueAnswer> => ({ value: price.value }));
  }
  const hook = (fiat: SendFiat, live: number | undefined, active = true) =>
    renderHook(({ version, on }) => useBtcPrices(fiat, on, version), { initialProps: { version: live, on: active } });

  it('are asked again with each live version, and the new ones shown', async () => {
    const price = { value: '80000' };
    const load = route(price);
    const { result, rerender } = hook({ currency: 'CHF', load, blockchain: 'BitcoinRegtest' }, 1);
    await settle();
    expect(load).toHaveBeenCalledTimes(3);
    expect(result.current.CHF?.price).toBe('80000');
    price.value = '81000';
    rerender({ version: 2, on: true });
    await settle();
    expect(load).toHaveBeenCalledTimes(6);
    expect(load).toHaveBeenLastCalledWith(SATS_PER_BTC, expect.any(String), 'BitcoinRegtest');
    expect(result.current).toMatchObject({ CHF: { price: '81000' }, EUR: { price: '81000' }, USD: { price: '81000' } });
    // The same version once more asks nothing.
    rerender({ version: 2, on: true });
    await settle();
    expect(load).toHaveBeenCalledTimes(6);
  });

  it('are asked once, as before, by a view that gives no live version', async () => {
    const load = route({ value: '80000' });
    const { rerender } = hook({ currency: 'CHF', load }, undefined);
    await settle();
    rerender({ version: undefined, on: false });
    rerender({ version: undefined, on: true });
    await settle();
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('keep the price shown while the new one is asked, and when that read fails', async () => {
    let fail = false;
    const load = jest.fn(async (): Promise<FiatValueAnswer> => {
      if (fail) throw new Error('PricesNotSynced');
      return { value: '80000' };
    });
    const { result, rerender } = hook({ currency: 'CHF', load }, 1);
    await settle();
    fail = true;
    rerender({ version: 2, on: true });
    expect(result.current.CHF?.price).toBe('80000');
    await settle();
    expect(result.current.CHF?.price).toBe('80000');
    // The next version asks again.
    fail = false;
    rerender({ version: 3, on: true });
    await settle();
    expect(load).toHaveBeenCalledTimes(9);
  });

  it('are asked once more after a request that was on its way when the version changed', async () => {
    const pending: ((answer: FiatValueAnswer) => void)[] = [];
    const load = jest.fn(() => new Promise<FiatValueAnswer>((resolve) => pending.push(resolve)));
    const { result, rerender } = hook({ currency: 'CHF', load }, 1);
    rerender({ version: 2, on: true });
    // Not twice at the same time.
    expect(load).toHaveBeenCalledTimes(3);
    // The answers from before the event are not the last word.
    await act(async () => pending.splice(0).forEach((resolve) => resolve({ value: '80000' })));
    expect(load).toHaveBeenCalledTimes(6);
    await act(async () => pending.splice(0).forEach((resolve) => resolve({ value: '81000' })));
    expect(result.current.CHF?.price).toBe('81000');
    expect(load).toHaveBeenCalledTimes(6);
  });

  // CONTRIBUTING.md, hard rule on events, point 6: what the safety poll detects is a defect of the event path.
  it('are logged as a defect of the event path when only the safety poll brings another price, once', async () => {
    const price = { value: '80000' };
    const load = route(price);
    const { rerender } = hook({ currency: 'CHF', load }, 1);
    await settle();
    // The poll reads what is shown: no change.
    publishLiveVersion(true);
    rerender({ version: 2, on: true });
    await settle();
    expect(log).not.toHaveBeenCalled();
    price.value = '81000';
    rerender({ version: 3, on: true });
    await settle();
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
    // A price an event brings is none.
    publishLiveVersion();
    price.value = '82000';
    rerender({ version: 4, on: true });
    await settle();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('are asked on the next entry into the amount step for a version that came while it was left', async () => {
    const price = { value: '80000' };
    const load = route(price);
    const { result, rerender } = hook({ currency: 'CHF', load }, 1);
    await settle();
    rerender({ version: 1, on: false });
    price.value = '81000';
    rerender({ version: 2, on: false });
    await settle();
    expect(load).toHaveBeenCalledTimes(3);
    rerender({ version: 2, on: true });
    await settle();
    expect(load).toHaveBeenCalledTimes(6);
    expect(result.current.CHF?.price).toBe('81000');
  });
});

describe('the value of the typed amount on a change wallet-api reports', () => {
  const wait = (ms: number) =>
    act(async () => {
      jest.advanceTimersByTime(ms);
      for (let round = 0; round < 10; round++) await Promise.resolve();
    });

  it('is asked again with each live version and stays on the screen until the answer is in', async () => {
    jest.useFakeTimers();
    let value = '12.00';
    const load = jest.fn(async (): Promise<FiatValueAnswer> => ({ value }));
    const fiat: SendFiat = { currency: 'CHF', load, blockchain: 'BitcoinRegtest' };
    const { result, rerender } = renderHook(({ version }) => useFiatValue(fiat, '15000', version), {
      initialProps: { version: 1 as number | undefined },
    });
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(result.current?.value).toBe('12.00');
    value = '12.15';
    rerender({ version: 2 });
    expect(result.current?.value).toBe('12.00');
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith('15000', 'chf', 'BitcoinRegtest');
    expect(result.current?.value).toBe('12.15');
    rerender({ version: 2 });
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps the value shown when the read of a change fails', async () => {
    jest.useFakeTimers();
    const load = jest.fn(async (): Promise<FiatValueAnswer> => ({ value: '12.00' }));
    const fiat: SendFiat = { currency: 'CHF', load };
    const { result, rerender } = renderHook(({ version }) => useFiatValue(fiat, '15000', version), {
      initialProps: { version: 1 },
    });
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    load.mockRejectedValueOnce(new Error('PricesNotSynced'));
    rerender({ version: 2 });
    await wait(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current?.value).toBe('12.00');
  });
});

describe('the send panel on a change wallet-api reports', () => {
  const PRICES: Record<WalletCurrency, string> = { CHF: '80000', EUR: '74000', USD: '90000' };

  function valueRoute() {
    return jest.fn(async (sats: string, currency: string): Promise<FiatValueAnswer> => {
      if (sats !== SATS_PER_BTC) return { value: '1.00' };
      return { value: PRICES[currency.toUpperCase() as WalletCurrency] };
    });
  }

  // A send that stays on its review until the visitor decides; the prepare answers wallet-api's values in CHF only.
  function reviewingSend() {
    return jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (input, confirm) => {
      const accepted = await confirm({
        ...REVIEW,
        amount: Number(input.amount),
        fiat: { chf: { amount: '12.00', fee: '0.11' } },
      });
      if (!accepted) throw new Error('declined');
      return { txid: 'a'.repeat(64) };
    });
  }

  function panel(live: number | undefined, loadFees: () => Promise<SendFees>, send: SendPayment, fiat?: SendFiat) {
    return (
      <PasskeySendPanel
        loadFees={loadFees}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        availableSats="150000"
        fiat={fiat}
        live={live}
      />
    );
  }

  async function openAmount(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    const dialog = screen.getByRole('dialog', { name: 'Enter address' });
    fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: ADDR } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await settle();
  }

  async function toReview(): Promise<HTMLElement> {
    fireEvent.change(screen.getByLabelText('Amount (BTC)'), { target: { value: '0.00015' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    return screen.findByTestId('passkey-send-review');
  }

  it("reads wallet-api's fees again with each live version while the form shows, and offers the new ones", async () => {
    let now = FEES;
    const loadFees = jest.fn(async () => now);
    const send = reviewingSend();
    const view = render(panel(1, loadFees, send));
    await settle();
    expect(loadFees).toHaveBeenCalledTimes(1);
    // On the scan.
    now = LATER;
    view.rerender(panel(2, loadFees, send));
    await settle();
    expect(loadFees).toHaveBeenCalledTimes(2);
    // On the amount step.
    await openAmount();
    now = { rates: { fast: 33, normal: 24, slow: 15 } };
    view.rerender(panel(3, loadFees, send));
    await settle();
    expect(loadFees).toHaveBeenCalledTimes(3);
    // The same version once more reads nothing.
    view.rerender(panel(3, loadFees, send));
    await settle();
    expect(loadFees).toHaveBeenCalledTimes(3);
    const review = await toReview();
    expect(review).toHaveTextContent('33 sat/vB');
    expect(review).toHaveTextContent('15 sat/vB');
    expect(review).not.toHaveTextContent('9 sat/vB');
  });

  it('leaves a prepared payment alone, and reads the fees once the form shows again', async () => {
    let now = FEES;
    const loadFees = jest.fn(async () => now);
    const send = reviewingSend();
    const view = render(panel(1, loadFees, send));
    await settle();
    await openAmount();
    const review = await toReview();
    expect(review).toHaveTextContent('9 sat/vB');
    now = LATER;
    view.rerender(panel(2, loadFees, send));
    await settle();
    view.rerender(panel(3, loadFees, send));
    await settle();
    // Nothing is read under the review, and it offers what it offered.
    expect(loadFees).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-send-review')).toHaveTextContent('9 sat/vB');
    expect(screen.getByTestId('passkey-send-review')).not.toHaveTextContent('31 sat/vB');
    expect(send).toHaveBeenCalledTimes(1);
    // Back on the form the versions that passed are read, once.
    await act(async () => fireEvent.click(within(review).getByRole('button', { name: 'Back' })));
    await settle();
    expect(loadFees).toHaveBeenCalledTimes(2);
    expect(await toReview()).toHaveTextContent('31 sat/vB');
  });

  it('takes no answer of a fee read that arrives after the payment was prepared', async () => {
    let answer!: (fees: SendFees) => void;
    const loadFees = jest
      .fn<Promise<SendFees>, []>()
      .mockResolvedValueOnce(FEES)
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      .mockResolvedValue(LATER);
    const send = reviewingSend();
    const view = render(panel(1, loadFees, send));
    await settle();
    await openAmount();
    view.rerender(panel(2, loadFees, send));
    await settle();
    expect(loadFees).toHaveBeenCalledTimes(2);
    await toReview();
    await act(async () => answer({ rates: { fast: 77, normal: 66, slow: 55 } }));
    expect(screen.getByTestId('passkey-send-review')).toHaveTextContent('9 sat/vB');
    expect(screen.getByTestId('passkey-send-review')).not.toHaveTextContent('77 sat/vB');
  });

  // The read of opening the panel is one of these reads: answered late, it never puts its fees over those of a version
  // that was read after it, on the form or under a prepared review (tr-c1d5ec8a55ac: Fast fell back from 31 to 9 sat/vB).
  it.each([
    ['on the form', false],
    ['under the review of a prepared payment', true],
  ])('drops the answer of the first fee read that arrives after a newer one, %s', async (_name, prepared) => {
    let first!: (fees: SendFees) => void;
    const loadFees = jest
      .fn<Promise<SendFees>, []>()
      .mockReturnValueOnce(new Promise((resolve) => (first = resolve)))
      .mockResolvedValue(LATER);
    const send = reviewingSend();
    const view = render(panel(1, loadFees, send));
    await settle();
    view.rerender(panel(2, loadFees, send));
    await settle();
    expect(loadFees).toHaveBeenCalledTimes(2);
    await openAmount();
    if (prepared) await toReview();
    await act(async () => first(FEES));
    const review = prepared ? screen.getByTestId('passkey-send-review') : await toReview();
    expect(review).toHaveTextContent('31 sat/vB');
    expect(review).not.toHaveTextContent('9 sat/vB');
  });

  it('drops the first fee read when the payment is prepared before it answers, and reads again on the form', async () => {
    let first!: (fees: SendFees) => void;
    const loadFees = jest
      .fn<Promise<SendFees>, []>()
      .mockReturnValueOnce(new Promise((resolve) => (first = resolve)))
      .mockResolvedValue(LATER);
    const send = reviewingSend();
    render(panel(1, loadFees, send));
    await settle();
    await openAmount();
    const review = await toReview();
    await act(async () => first(FEES));
    expect(screen.getByTestId('passkey-send-review')).not.toHaveTextContent('9 sat/vB');
    // Back on the form the read that was ended is asked again.
    await act(async () => fireEvent.click(within(review).getByRole('button', { name: 'Back' })));
    await settle();
    expect(loadFees).toHaveBeenCalledTimes(2);
    expect(await toReview()).toHaveTextContent('31 sat/vB');
  });

  // CONTRIBUTING.md, hard rule on events, point 6.
  it('logs fees that only the safety poll brought as a defect of the event path, once', async () => {
    let now = FEES;
    const loadFees = jest.fn(async () => now);
    const send = reviewingSend();
    const view = render(panel(1, loadFees, send));
    await settle();
    publishLiveVersion(true);
    view.rerender(panel(2, loadFees, send));
    await settle();
    expect(lost()).toEqual([]);
    now = LATER;
    view.rerender(panel(3, loadFees, send));
    await settle();
    expect(lost()).toEqual([[LOST_LIVE_EVENT]]);
    publishLiveVersion();
    now = FEES;
    view.rerender(panel(4, loadFees, send));
    await settle();
    expect(lost()).toHaveLength(1);
  });

  it('keeps the fees shown when the read of a change fails, and reads again with the next one', async () => {
    const loadFees = jest
      .fn<Promise<SendFees>, []>()
      .mockResolvedValueOnce(FEES)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue(LATER);
    const send = reviewingSend();
    const view = render(panel(1, loadFees, send));
    await settle();
    await openAmount();
    view.rerender(panel(2, loadFees, send));
    await settle();
    expect(loadFees).toHaveBeenCalledTimes(2);
    view.rerender(panel(3, loadFees, send));
    await settle();
    expect(loadFees).toHaveBeenCalledTimes(3);
    expect(await toReview()).toHaveTextContent('31 sat/vB');
  });

  it('reads the fees once, as before, in a view that gives no live version', async () => {
    const loadFees = jest.fn(async () => FEES);
    const send = reviewingSend();
    const view = render(panel(undefined, loadFees, send));
    await settle();
    await openAmount();
    view.rerender(panel(undefined, loadFees, send));
    await settle();
    expect(loadFees).toHaveBeenCalledTimes(1);
  });

  it('asks the prices of one bitcoin again on the amount step', async () => {
    const load = valueRoute();
    const loadFees = async () => FEES;
    const send = reviewingSend();
    const fiat: SendFiat = { currency: 'CHF', load, blockchain: 'BitcoinRegtest' };
    const view = render(panel(1, loadFees, send, fiat));
    await settle();
    await openAmount();
    const asked = () => load.mock.calls.filter(([sats]) => sats === SATS_PER_BTC).length;
    expect(asked()).toBe(3);
    view.rerender(panel(2, loadFees, send, fiat));
    await settle();
    expect(asked()).toBe(6);
  });

  it('follows the display currency on the form, and keeps the one of a prepared payment under its review', async () => {
    const load = valueRoute();
    const loadFees = async () => FEES;
    const send = reviewingSend();
    const fiat = (currency: WalletCurrency): SendFiat => ({ currency, load, blockchain: 'BitcoinRegtest' });
    const view = render(panel(1, loadFees, send, fiat('CHF')));
    await settle();
    await openAmount();
    // On the form the new currency is offered at once.
    view.rerender(panel(2, loadFees, send, fiat('EUR')));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    expect(screen.getByRole('button', { name: 'sats, switch to EUR' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'sats, switch to EUR' }));
    fireEvent.click(screen.getByRole('button', { name: 'EUR, switch to CHF' }));
    fireEvent.click(screen.getByRole('button', { name: 'CHF, switch to USD' }));
    fireEvent.click(screen.getByRole('button', { name: 'USD, switch to BTC' }));
    view.rerender(panel(3, loadFees, send, fiat('CHF')));
    await settle();
    const review = await toReview();
    expect(within(review).getByTestId('passkey-review-fiat')).toHaveTextContent('12.00');
    // The currency changes while the payment is prepared: its values stay those of its currency.
    view.rerender(panel(4, loadFees, send, fiat('EUR')));
    await settle();
    expect(within(screen.getByTestId('passkey-send-review')).getByTestId('passkey-review-fiat')).toHaveTextContent(
      '12.00',
    );
    // Back on the form the currency is the new one.
    await act(async () => fireEvent.click(within(review).getByRole('button', { name: 'Back' })));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    expect(screen.getByRole('button', { name: 'sats, switch to EUR' })).toBeInTheDocument();
  });
});
