// The send amount in the display currency (switch walletFiatAmount, with walletBtcAmount and walletFiatValues). The
// panel turns a fiat amount into whole sats at wallet-api's price of one bitcoin (the value route the send page already
// reads); wallet-api receives and judges only those sats.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn(), isCopying: false }) }));
jest.mock('../components/payment/qr-code', () => ({ QrBasic: () => null }));
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => undefined }));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));

import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import {
  entrySats,
  entryUnits,
  exceedsBalance,
  fiatToSats,
  nextEntryUnit,
  parseFiat,
  SATS_PER_BTC,
  satsToFiat,
  switchEntryUnit,
  usablePrice,
  useBtcPrices,
} from '../components/home/wallet/passkey-fiat-amount';
import {
  FIAT_VALUE_DEBOUNCE_MS,
  type FiatValueAnswer,
  type SendFiat,
} from '../components/home/wallet/passkey-fiat-value';
import type { WalletCurrency } from '../components/home/wallet/passkey-price';
import {
  PasskeySendPanel,
  SEND_HIGHEST,
  type SendPayment,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';
import { FeatureFlags } from '../config/feature-flags';

// A valid regtest address: the panel checks the recipient against the wallet's network as it is entered.
const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const FEES = { rates: { fast: 9, normal: 4, slow: 1 } };
// Prices of one bitcoin, as wallet-api's value route answers them for SATS_PER_BTC.
const PRICES: Record<WalletCurrency, string> = { CHF: '80000', EUR: '74000', USD: '90000' };
const prices = (currency: WalletCurrency): string | undefined => PRICES[currency];

describe('the conversion of a fiat amount', () => {
  it('reads fiat with at most 2 decimals and the separators of the language', () => {
    expect(parseFiat('12')).toBe('12');
    expect(parseFiat(' 12.5 ')).toBe('12.5');
    expect(parseFiat('12.05')).toBe('12.05');
    expect(parseFiat('.5')).toBe('0.5');
    expect(parseFiat('5.')).toBe('5');
    expect(parseFiat('12,5', ',')).toBe('12.5');
    expect(parseFiat('12.5', ',')).toBe('12.5');
    for (const text of ['', '.', '12,5', '1.234', '-1', '1e2', '1,000.00', 'ten', '0.0.1']) {
      expect(parseFiat(text)).toBeUndefined();
    }
  });

  it('turns fiat into whole sats, rounded half up', () => {
    expect(fiatToSats('12', '80000')).toBe('15000');
    expect(fiatToSats('12.00', '80000')).toBe('15000');
    // 12512.5 sats: half a sat rounds up.
    expect(fiatToSats('10.01', '80000')).toBe('12513');
    // 12.5 sats.
    expect(fiatToSats('0.01', '80000')).toBe('13');
    // 12.4875 sats.
    expect(fiatToSats('0.01', '80080')).toBe('12');
    expect(fiatToSats('0', '80000')).toBe('0');
    expect(fiatToSats('9,88', '80000', ',')).toBe('12350');
  });

  it('turns whole sats into fiat with 2 decimals, rounded half up', () => {
    expect(satsToFiat('15000', '80000')).toBe('12.00');
    expect(satsToFiat('12345', '80000')).toBe('9.88');
    // 0.005: half a cent rounds up.
    expect(satsToFiat('5', '100000')).toBe('0.01');
    expect(satsToFiat('4', '100000')).toBe('0.00');
    expect(satsToFiat('1', '80000')).toBe('0.00');
    expect(satsToFiat('15000', '80000', ',')).toBe('12,00');
    expect(satsToFiat('0.5', '80000')).toBeUndefined();
    expect(satsToFiat('max', '80000')).toBeUndefined();
  });

  it('converts nothing without a usable price', () => {
    for (const price of [undefined, '0', '0.00', '-80000', 'NaN', 'abc', 'Infinity']) {
      expect(usablePrice(price)).toBeUndefined();
      expect(fiatToSats('12', price)).toBeUndefined();
      expect(satsToFiat('15000', price)).toBeUndefined();
    }
    expect(usablePrice('80000.5')?.toFixed()).toBe('80000.5');
  });

  it('reads the sats of a text in any unit', () => {
    expect(entrySats('0.00015', 'btc', undefined)).toBe('15000');
    expect(entrySats('15000', 'sats', undefined)).toBe('15000');
    expect(entrySats('12', 'CHF', '80000')).toBe('15000');
    expect(entrySats('12', 'CHF', undefined)).toBeUndefined();
  });

  it('offers BTC, sats and the display currency first, only currencies with a price', () => {
    expect(entryUnits('CHF', () => true)).toEqual(['btc', 'sats', 'CHF', 'EUR', 'USD']);
    expect(entryUnits('EUR', () => true)).toEqual(['btc', 'sats', 'EUR', 'CHF', 'USD']);
    expect(entryUnits('USD', (currency) => currency !== 'CHF')).toEqual(['btc', 'sats', 'USD', 'EUR']);
    expect(entryUnits('CHF', () => false)).toEqual(['btc', 'sats']);
    const units = entryUnits('CHF', () => true);
    expect(nextEntryUnit('btc', units)).toBe('sats');
    expect(nextEntryUnit('sats', units)).toBe('CHF');
    expect(nextEntryUnit('USD', units)).toBe('btc');
    expect(nextEntryUnit('EUR', ['btc', 'sats'])).toBe('btc');
  });

  it('switches the unit with the sats of the last switch, so a round trip gives back the typed amount', () => {
    const toChf = switchEntryUnit('0.00012345', 'btc', 'CHF', prices);
    expect(toChf).toEqual({ text: '9.88', sats: '12345' });
    const toEur = switchEntryUnit(toChf.text, 'CHF', 'EUR', prices, '.', '.', toChf.sats);
    expect(toEur).toEqual({ text: '9.14', sats: '12345' });
    expect(switchEntryUnit(toEur.text, 'EUR', 'btc', prices, '.', '.', toEur.sats)).toEqual({
      text: '0.00012345',
      sats: '12345',
    });
    // Without the kept sats (the user typed the fiat) the text itself is converted.
    expect(switchEntryUnit('9.88', 'CHF', 'sats', prices)).toEqual({ text: '12350', sats: '12350' });
  });

  it('clears the field for a text that is no amount or a currency without a price', () => {
    expect(switchEntryUnit('', 'btc', 'CHF', prices)).toEqual({ text: '' });
    expect(switchEntryUnit('abc', 'btc', 'CHF', prices)).toEqual({ text: '' });
    expect(switchEntryUnit('1.234', 'CHF', 'btc', prices)).toEqual({ text: '' });
    expect(switchEntryUnit('0.00015', 'btc', 'CHF', () => undefined)).toEqual({ text: '' });
    expect(switchEntryUnit('12', 'CHF', 'btc', () => undefined)).toEqual({ text: '' });
  });

  it('keeps the text and the kept sats of a switch to the same unit', () => {
    expect(switchEntryUnit('9.88', 'CHF', 'CHF', prices, '.', '.', '12345')).toEqual({ text: '9.88', sats: '12345' });
    // Not even a text that is no amount is cleared: nothing is converted.
    expect(switchEntryUnit('abc', 'btc', 'btc', prices)).toEqual({ text: 'abc', sats: undefined });
  });

  it('checks the balance in whole sats; Send everything and an unknown balance pass', () => {
    expect(exceedsBalance('150001', '150000')).toBe(true);
    expect(exceedsBalance('150000', '150000')).toBe(false);
    expect(exceedsBalance('max', '150000')).toBe(false);
    expect(exceedsBalance(undefined, '150000')).toBe(false);
    expect(exceedsBalance('150001', undefined)).toBe(false);
    expect(exceedsBalance('150001', '')).toBe(false);
  });

  it('rounds the balance down, so the shown balance typed back never exceeds it', () => {
    // 149 995 sats at CHF 80 000 are CHF 119.996: half up would show 120.00, which is 150 000 sats.
    expect(satsToFiat('149995', '80000')).toBe('120.00');
    expect(satsToFiat('149995', '80000', '.', 'down')).toBe('119.99');
    expect(satsToFiat('149995', '80000', ',', 'down')).toBe('119,99');
    expect(exceedsBalance(fiatToSats('119.99', '80000'), '149995')).toBe(false);
    expect(exceedsBalance(fiatToSats('120.00', '80000'), '149995')).toBe(true);
    // A whole number of cents stays as it is.
    expect(satsToFiat('150000', '80000', '.', 'down')).toBe('120.00');
    // Any balance that is no whole number of cents: the floored value converts back to at most the balance.
    for (const balance of ['1', '7', '12345', '149995', '149999', '2099999997690000']) {
      for (const price of ['80000', '74000.37', '90000.01', '1']) {
        const shown = satsToFiat(balance, price, '.', 'down') as string;
        expect(exceedsBalance(fiatToSats(shown, price), balance)).toBe(false);
      }
    }
  });
});

describe('the prices of one bitcoin', () => {
  function deferredLoad() {
    const pending: { currency: string; resolve: (answer: FiatValueAnswer) => void }[] = [];
    const load = jest.fn(
      (_sats: string, currency: string) =>
        new Promise<FiatValueAnswer>((resolve) => {
          pending.push({ currency, resolve });
        }),
    );
    return { load, pending };
  }

  it('keeps the answers that arrive after the amount step was left and entered again', async () => {
    const { load, pending } = deferredLoad();
    const fiat: SendFiat = { currency: 'CHF', load, blockchain: 'BitcoinRegtest' };
    const { result, rerender } = renderHook(({ active }) => useBtcPrices(fiat, active), {
      initialProps: { active: true },
    });
    expect(load).toHaveBeenCalledTimes(3);
    // Left and entered again before any answer: the requests on their way are not asked again.
    rerender({ active: false });
    rerender({ active: true });
    expect(load).toHaveBeenCalledTimes(3);
    await act(async () => {
      for (const { currency, resolve } of pending) resolve({ value: PRICES[currency.toUpperCase() as WalletCurrency] });
    });
    expect(result.current).toEqual({
      CHF: { price: '80000', testValue: false, stale: false },
      EUR: { price: '74000', testValue: false, stale: false },
      USD: { price: '90000', testValue: false, stale: false },
    });
  });

  it('keeps the answers that arrive while the amount step is left', async () => {
    const { load, pending } = deferredLoad();
    const fiat: SendFiat = { currency: 'CHF', load, blockchain: 'BitcoinRegtest' };
    const { result, rerender } = renderHook(({ active }) => useBtcPrices(fiat, active), {
      initialProps: { active: true },
    });
    rerender({ active: false });
    await act(async () => {
      for (const { currency, resolve } of pending) resolve({ value: PRICES[currency.toUpperCase() as WalletCurrency] });
    });
    rerender({ active: true });
    expect(load).toHaveBeenCalledTimes(3);
    expect(Object.keys(result.current)).toEqual(['CHF', 'EUR', 'USD']);
  });

  it('asks a currency again on the next entry after its request failed', async () => {
    const load = jest.fn(async (_sats: string, currency: string): Promise<FiatValueAnswer> => {
      if (currency === 'usd' && load.mock.calls.length <= 3) throw new Error('PricesNotSynced');
      return { value: PRICES[currency.toUpperCase() as WalletCurrency] };
    });
    const fiat: SendFiat = { currency: 'CHF', load, blockchain: 'BitcoinRegtest' };
    const { result, rerender } = renderHook(({ active }) => useBtcPrices(fiat, active), {
      initialProps: { active: true },
    });
    await act(async () => undefined);
    expect(result.current.USD).toBeUndefined();
    rerender({ active: false });
    rerender({ active: true });
    await act(async () => undefined);
    expect(load).toHaveBeenCalledTimes(4);
    expect(result.current.USD).toEqual({ price: '90000', testValue: false, stale: false });
  });

  it("keeps wallet-api's mark of a price that is not current", async () => {
    const load = jest.fn(async (_sats: string, currency: string): Promise<FiatValueAnswer> => {
      if (currency === 'chf') return { value: '80000', stale: true };
      return { value: '74000', stale: false, testValue: true };
    });
    const fiat: SendFiat = { currency: 'CHF', load, blockchain: 'BitcoinRegtest' };
    const { result } = renderHook(() => useBtcPrices(fiat, true));
    await act(async () => undefined);
    expect(result.current.CHF).toEqual({ price: '80000', testValue: false, stale: true });
    expect(result.current.EUR).toEqual({ price: '74000', testValue: true, stale: false });
  });

  it('drops the answers that arrive after the panel is gone', async () => {
    const { load, pending } = deferredLoad();
    const fiat: SendFiat = { currency: 'CHF', load, blockchain: 'BitcoinRegtest' };
    const { result, unmount } = renderHook(() => useBtcPrices(fiat, true));
    const before = result.current;
    unmount();
    await act(async () => {
      for (const { resolve } of pending) resolve({ value: '80000' });
    });
    expect(before).toEqual({});
  });

  it('asks a currency again on the next entry after its answer named no usable price', async () => {
    const load = jest.fn(async (_sats: string, currency: string): Promise<FiatValueAnswer> => {
      if (currency === 'eur' && load.mock.calls.length <= 3) return { value: '0' };
      return { value: PRICES[currency.toUpperCase() as WalletCurrency] };
    });
    const fiat: SendFiat = { currency: 'CHF', load, blockchain: 'BitcoinRegtest' };
    const { result, rerender } = renderHook(({ active }) => useBtcPrices(fiat, active), {
      initialProps: { active: true },
    });
    await act(async () => undefined);
    expect(result.current.EUR).toBeUndefined();
    expect(result.current.CHF).toEqual({ price: '80000', testValue: false, stale: false });
    rerender({ active: false });
    rerender({ active: true });
    await act(async () => undefined);
    expect(load).toHaveBeenCalledTimes(4);
    expect(load).toHaveBeenLastCalledWith(SATS_PER_BTC, 'eur', 'BitcoinRegtest');
    expect(result.current.EUR).toEqual({ price: '74000', testValue: false, stale: false });
  });

  it('asks without a blockchain when the page names none', async () => {
    const load = jest.fn(async (_sats: string, currency: string): Promise<FiatValueAnswer> => ({
      value: PRICES[currency.toUpperCase() as WalletCurrency],
    }));
    const fiat: SendFiat = { currency: 'CHF', load };
    const { result } = renderHook(() => useBtcPrices(fiat, true));
    await act(async () => undefined);
    expect(load).toHaveBeenCalledTimes(3);
    expect(load).toHaveBeenCalledWith(SATS_PER_BTC, 'chf', undefined);
    expect(result.current.CHF).toEqual({ price: '80000', testValue: false, stale: false });
  });

  // `version` is the live version: every `ready` of wallet-api's stream raises it.
  function versioned(load: SendFiat['load']) {
    const fiat: SendFiat = { currency: 'CHF', load, blockchain: 'BitcoinRegtest' };
    return renderHook(({ version, held }) => useBtcPrices(fiat, true, version, held), {
      initialProps: { version: 0, held: false },
    });
  }

  it('asks again with a new live version and keeps the price before until the answer, or after a failure', async () => {
    const { load, pending } = deferredLoad();
    const { result, rerender } = versioned(load);
    await act(async () => pending.forEach(({ resolve }) => resolve({ value: '80000' })));
    rerender({ version: 1, held: false });
    expect(load).toHaveBeenCalledTimes(6);
    expect(result.current.CHF?.price).toBe('80000');
    await act(async () => pending.slice(3).forEach(({ resolve }) => resolve({ value: '90000' })));
    expect(result.current.CHF?.price).toBe('90000');
    load.mockImplementation(() => Promise.reject(new Error('PricesNotSynced')));
    rerender({ version: 2, held: false });
    await act(async () => undefined);
    expect(result.current.CHF?.price).toBe('90000');
  });

  it('shows the answer that was on its way when the version changed, and asks once more', async () => {
    const { load, pending } = deferredLoad();
    const { result, rerender } = versioned(load);
    rerender({ version: 1, held: false });
    expect(load).toHaveBeenCalledTimes(3);
    await act(async () => pending.slice(0, 3).forEach(({ resolve }) => resolve({ value: '80000' })));
    expect(result.current.CHF?.price).toBe('80000');
    expect(load).toHaveBeenCalledTimes(6);
    await act(async () => pending.slice(3).forEach(({ resolve }) => resolve({ value: '90000' })));
    expect(result.current.CHF?.price).toBe('90000');
    expect(load).toHaveBeenCalledTimes(6);
  });

  // Events every 260 ms, answers after 350 ms: the version has always changed again when an answer arrives.
  it('moves the price on with every answer while events never rest', async () => {
    jest.useFakeTimers();
    try {
      let price = 80_000;
      const load = jest.fn(() => {
        const value = String((price += 1000));
        return new Promise<FiatValueAnswer>((resolve) => setTimeout(() => resolve({ value }), 350));
      });
      const { result, rerender } = versioned(load);
      const shown: (string | undefined)[] = [];
      for (let version = 1; version <= 6; version += 1) {
        await act(async () => {
          jest.advanceTimersByTime(260);
        });
        rerender({ version, held: false });
        shown.push(result.current.CHF?.price);
      }
      // Three currencies a round: the CHF of the first is 81000, of the second 84000, and so on. A round starts when the
      // one before has answered, so every second step brings a new price.
      expect(shown).toEqual([undefined, '81000', '81000', '84000', '84000', '87000']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks a currency again only for the version whose answer brought no price', async () => {
    const { load, pending } = deferredLoad();
    const { result, rerender } = versioned(load);
    rerender({ version: 1, held: false });
    // The request of version 0 names no price, so the one of version 1 starts: while it runs it is not asked again.
    await act(async () => pending.slice(0, 3).forEach(({ resolve }) => resolve({ value: '0' })));
    rerender({ version: 1, held: true });
    rerender({ version: 1, held: false });
    expect(load).toHaveBeenCalledTimes(6);
    await act(async () => pending.slice(3).forEach(({ resolve }) => resolve({ value: '90000' })));
    expect(result.current.CHF?.price).toBe('90000');
  });

  it('changes no price while an amount holds it, and asks again once it is released', async () => {
    const { load, pending } = deferredLoad();
    const { result, rerender } = versioned(load);
    await act(async () => pending.forEach(({ resolve }) => resolve({ value: '80000' })));
    // The answer of a read that was on its way when the amount was typed.
    rerender({ version: 1, held: false });
    rerender({ version: 1, held: true });
    await act(async () => pending.slice(3).forEach(({ resolve }) => resolve({ value: '90000' })));
    expect(result.current.CHF?.price).toBe('80000');
    rerender({ version: 2, held: true });
    expect(load).toHaveBeenCalledTimes(6);
    rerender({ version: 2, held: false });
    expect(load).toHaveBeenCalledTimes(9);
    await act(async () => pending.slice(6).forEach(({ resolve }) => resolve({ value: '100000' })));
    expect(result.current.CHF?.price).toBe('100000');
  });

  it('drops the failures that arrive after the panel is gone', async () => {
    const rejects: ((error: Error) => void)[] = [];
    const load = jest.fn(
      () =>
        new Promise<FiatValueAnswer>((_resolve, reject) => {
          rejects.push(reject);
        }),
    );
    const fiat: SendFiat = { currency: 'CHF', load, blockchain: 'BitcoinRegtest' };
    const { result, unmount } = renderHook(() => useBtcPrices(fiat, true));
    expect(load).toHaveBeenCalledTimes(3);
    const before = result.current;
    unmount();
    await act(async () => {
      for (const reject of rejects) reject(new Error('PricesNotSynced'));
    });
    expect(before).toEqual({});
  });
});

describe('the send amount in fiat', () => {
  // The fee choice is the one of the switch walletUltraFee off (Normal preselected); its own cases are in
  // passkey-ultra-fee.test.tsx.
  const switches = {
    btc: FeatureFlags.walletBtcAmount,
    fiatValues: FeatureFlags.walletFiatValues,
    fiatAmount: FeatureFlags.walletFiatAmount,
    custom: FeatureFlags.walletCustomFee,
    ultra: FeatureFlags.walletUltraFee,
  };

  beforeEach(() => {
    FeatureFlags.walletBtcAmount = true;
    FeatureFlags.walletFiatValues = true;
    FeatureFlags.walletFiatAmount = true;
    FeatureFlags.walletCustomFee = false;
    FeatureFlags.walletUltraFee = false;
  });

  afterEach(() => {
    FeatureFlags.walletBtcAmount = switches.btc;
    FeatureFlags.walletFiatValues = switches.fiatValues;
    FeatureFlags.walletFiatAmount = switches.fiatAmount;
    FeatureFlags.walletCustomFee = switches.custom;
    FeatureFlags.walletUltraFee = switches.ultra;
  });

  const REVIEW: SendReview = { destination: ADDR, amount: 15000, fee: 141, feeRate: 4, change: 84859 };

  // The value route: the price for one bitcoin, a placeholder value for any other amount. `refuse` names currencies
  // whose price wallet-api does not answer.
  function valueRoute(refuse: string[] = [], testValue = false) {
    return jest.fn(async (sats: string, currency: string): Promise<FiatValueAnswer> => {
      if (sats !== SATS_PER_BTC) return { value: '1.00', testValue };
      if (refuse.includes(currency)) throw new Error('PricesNotSynced');
      return { value: PRICES[currency.toUpperCase() as WalletCurrency], testValue };
    });
  }

  function reviewingSend(review: SendReview = REVIEW) {
    return jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (input, confirm) => {
      const accepted = await confirm({ ...review, amount: input.amount === 'max' ? 150000 : input.amount });
      if (!accepted) throw new Error('declined');
      return { txid: 'a'.repeat(64) };
    });
  }

  async function renderPanel(
    fiat: SendFiat | undefined,
    send: SendPayment = jest.fn(),
    availableSats = '150000',
  ): Promise<void> {
    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        availableSats={availableSats}
        fiat={fiat}
      />,
    );
    await act(async () => undefined);
  }

  async function openAmount(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    const dialog = screen.getByRole('dialog', { name: 'Enter address' });
    fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: ADDR } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await act(async () => undefined);
  }

  const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
  const type = (name: string, text: string) => fireEvent.change(field(name), { target: { value: text } });
  const chip = (name: string) => screen.getByRole('button', { name });
  const continueButton = () => screen.getByRole('button', { name: 'Continue' });

  it('refuses a fiat amount below the dust limit, and fills the BTC of a BIP21 URI into BTC again', async () => {
    await renderPanel({ currency: 'CHF', load: valueRoute(), blockchain: 'BitcoinRegtest' });
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    // CHF 0.10 at CHF 80 000 are 125 sats, below the 294 sats of the P2WPKH recipient; a fiat entry keeps the unit BTC,
    // so the minimum shows in BTC.
    type('Amount (CHF)', '0.10');
    expect(screen.getByTestId('passkey-send-dust')).toHaveTextContent('The minimum is 0.00000294 BTC.');
    expect(field('Amount (CHF)')).toHaveAttribute('aria-invalid', 'true');
    expect(continueButton()).toBeDisabled();
    // The URI names BTC: its amount goes into the BTC field, not the CHF one.
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    const dialog = screen.getByRole('dialog', { name: 'Enter address' });
    fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), {
      target: { value: `bitcoin:${ADDR}?amount=0.0002` },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await act(async () => undefined);
    expect(screen.queryByLabelText('Amount (CHF)')).not.toBeInTheDocument();
    expect(field('Amount (BTC)')).toHaveValue('0.0002');
    expect(screen.queryByTestId('passkey-send-dust')).not.toBeInTheDocument();
    expect(continueButton()).toBeEnabled();
  });

  it('with the switch off offers BTC and sats only and asks for no price', async () => {
    FeatureFlags.walletFiatAmount = false;
    const load = valueRoute();
    await renderPanel({ currency: 'CHF', load, blockchain: 'BitcoinRegtest' });
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to BTC'));
    expect(chip('BTC, switch to sats')).toBeInTheDocument();
    expect(load).not.toHaveBeenCalledWith(SATS_PER_BTC, expect.anything(), expect.anything());
    expect(screen.queryByTestId('passkey-amount-btc')).not.toBeInTheDocument();
  });

  it('without the fiat values of walletFiatValues offers BTC and sats only', async () => {
    await renderPanel(undefined);
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    expect(chip('sats, switch to BTC')).toBeInTheDocument();
  });

  it('asks the price of one bitcoin once per currency and cycles BTC, sats, the display currency and the others', async () => {
    const load = valueRoute();
    await renderPanel({ currency: 'EUR', load, blockchain: 'BitcoinRegtest' });
    await openAmount();
    expect(load).toHaveBeenCalledWith(SATS_PER_BTC, 'chf', 'BitcoinRegtest');
    expect(load).toHaveBeenCalledWith(SATS_PER_BTC, 'eur', 'BitcoinRegtest');
    expect(load).toHaveBeenCalledWith(SATS_PER_BTC, 'usd', 'BitcoinRegtest');
    expect(load.mock.calls.filter(([sats]) => sats === SATS_PER_BTC)).toHaveLength(3);
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to EUR'));
    expect(chip('EUR, switch to CHF')).toHaveTextContent(/^EUR$/);
    expect(field('Amount (EUR)')).toHaveAttribute('inputmode', 'decimal');
    fireEvent.click(chip('EUR, switch to CHF'));
    fireEvent.click(chip('CHF, switch to USD'));
    fireEvent.click(chip('USD, switch to BTC'));
    expect(chip('BTC, switch to sats')).toBeInTheDocument();
    expect(load.mock.calls.filter(([sats]) => sats === SATS_PER_BTC)).toHaveLength(3);
  });

  it('leaves out a currency without a price, and fiat altogether without any', async () => {
    await renderPanel({ currency: 'CHF', load: valueRoute(['usd']), blockchain: 'BitcoinRegtest' });
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    fireEvent.click(chip('CHF, switch to EUR'));
    expect(chip('EUR, switch to BTC')).toBeInTheDocument();
  });

  it('offers no fiat while wallet-api answers no price', async () => {
    await renderPanel({ currency: 'CHF', load: valueRoute(['chf', 'eur', 'usd']), blockchain: 'BitcoinRegtest' });
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    expect(chip('sats, switch to BTC')).toBeInTheDocument();
  });

  it('shows the BTC of a fiat amount and sends those whole sats, fixed at Continue, shown in BTC on the review', async () => {
    const send = reviewingSend();
    await renderPanel({ currency: 'CHF', load: valueRoute(), blockchain: 'BitcoinRegtest' }, send);
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    type('Amount (CHF)', '10.01');
    // 12512.5 sats at CHF 80 000: whole sats, half up.
    expect(screen.getByTestId('passkey-amount-btc')).toHaveTextContent(/^0\.00012513 BTC$/);
    // No value of wallet-api below a fiat entry: the field is the value.
    expect(screen.queryByTestId('passkey-amount-fiat')).not.toBeInTheDocument();
    expect(screen.getByText('Available ≈ CHF 120.00')).toBeInTheDocument();
    fireEvent.click(continueButton());
    const review = await screen.findByTestId('passkey-send-review');
    expect(send).toHaveBeenCalledWith(
      { destination: ADDR, amount: '12513', feeRate: 'normal', unit: 'btc' },
      expect.any(Function),
    );
    expect(within(review).getByText('0.00012513 BTC')).toHaveClass('passkey-review-value');
    // A change of the fee prepares the same sats again, never a new conversion.
    fireEvent.click(within(review).getByRole('button', { name: /^Fast/ }));
    await act(async () => undefined);
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: '12513', feeRate: 'fast', unit: 'btc' },
      expect.any(Function),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    const done = await screen.findByTestId('passkey-send-done');
    expect(within(done).getByText('0.00012513 BTC')).toBeInTheDocument();
  });

  it('sends the highest amount wallet-api names in place of a fiat amount that needs too many coins', async () => {
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (input, confirm) => {
      if (Number(input.amount) > 20_000) throw Object.assign(new Error('x'), { code: 'TooManyInputs', max: 20_000 });
      await confirm({ ...REVIEW, amount: input.amount });
      return new Promise(() => undefined);
    });
    await renderPanel({ currency: 'CHF', load: valueRoute(), blockchain: 'BitcoinRegtest' }, send);
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    type('Amount (CHF)', '60');
    await act(async () => fireEvent.click(continueButton()));
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ amount: '75000' }), expect.any(Function));
    await act(async () => fireEvent.click(chip(SEND_HIGHEST.replace('{{amount}}', '0.0002 BTC'))));
    // Exactly those sats, not what the fiat text would convert to.
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ amount: '20000' }), expect.any(Function));
    expect(screen.getByTestId('passkey-send-review')).toHaveTextContent('0.0002 BTC');
    expect(chip('Confirm and send')).toBeEnabled();
  });

  it('marks the BTC and the balance of a fiat entry whose price is not current, and only in that currency', async () => {
    // CHF's price is stale, EUR's is current (DFXswiss/app#2106).
    const load = jest.fn(async (sats: string, currency: string): Promise<FiatValueAnswer> => {
      if (sats !== SATS_PER_BTC) return { value: '1.00' };
      return { value: PRICES[currency.toUpperCase() as WalletCurrency], stale: currency === 'chf' };
    });
    await renderPanel({ currency: 'CHF', load, blockchain: 'BitcoinRegtest' });
    await openAmount();
    // In BTC no price of one bitcoin is shown, so no mark.
    expect(screen.queryByTestId('passkey-amount-price-stale')).not.toBeInTheDocument();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    // The empty field already shows the balance at that price.
    expect(screen.getByText('Available ≈ CHF 120.00')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-amount-price-stale')).toHaveTextContent(/^Prices are not current\.$/);
    type('Amount (CHF)', '10.01');
    expect(screen.getByTestId('passkey-amount-btc')).toHaveTextContent(/^0\.00012513 BTC$/);
    expect(screen.getByTestId('passkey-amount-price-stale')).toHaveTextContent(/^Prices are not current\.$/);
    fireEvent.click(chip('CHF, switch to EUR'));
    expect(screen.getByTestId('passkey-amount-btc')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-amount-price-stale')).not.toBeInTheDocument();
  });

  it('keeps the typed BTC through a round trip over the currencies', async () => {
    await renderPanel({ currency: 'CHF', load: valueRoute(), blockchain: 'BitcoinRegtest' });
    await openAmount();
    type('Amount (BTC)', '0.00012345');
    fireEvent.click(chip('BTC, switch to sats'));
    expect(field('Amount (sats)')).toHaveValue('12345');
    fireEvent.click(chip('sats, switch to CHF'));
    expect(field('Amount (CHF)')).toHaveValue('9.88');
    expect(screen.getByTestId('passkey-amount-btc')).toHaveTextContent(/^0\.00012345 BTC$/);
    fireEvent.click(chip('CHF, switch to EUR'));
    expect(field('Amount (EUR)')).toHaveValue('9.14');
    fireEvent.click(chip('EUR, switch to USD'));
    expect(field('Amount (USD)')).toHaveValue('11.11');
    fireEvent.click(chip('USD, switch to BTC'));
    expect(field('Amount (BTC)')).toHaveValue('0.00012345');
  });

  it('a typed fiat amount converts at its own text', async () => {
    await renderPanel({ currency: 'CHF', load: valueRoute(), blockchain: 'BitcoinRegtest' });
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    type('Amount (CHF)', '12');
    fireEvent.click(chip('CHF, switch to EUR'));
    expect(field('Amount (EUR)')).toHaveValue('11.10');
    fireEvent.click(chip('EUR, switch to USD'));
    fireEvent.click(chip('USD, switch to BTC'));
    expect(field('Amount (BTC)')).toHaveValue('0.00015');
  });

  it('keeps Continue disabled for a fiat text that is no amount', async () => {
    await renderPanel({ currency: 'CHF', load: valueRoute(), blockchain: 'BitcoinRegtest' });
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    for (const text of ['12.345', '-1', '1e2', 'ten']) {
      type('Amount (CHF)', text);
      expect(continueButton()).toBeDisabled();
      expect(screen.queryByTestId('passkey-amount-btc')).not.toBeInTheDocument();
    }
  });

  it('refuses more than the balance in fiat and in BTC', async () => {
    await renderPanel({ currency: 'CHF', load: valueRoute(), blockchain: 'BitcoinRegtest' });
    await openAmount();
    type('Amount (BTC)', '0.00150001');
    const alert = screen.getByTestId('passkey-amount-over-balance');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('Your balance is not enough for this (including the network fee).');
    expect(continueButton()).toBeDisabled();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    // CHF 120.01 is 150 012.5 sats, more than the 150 000 of the balance.
    type('Amount (CHF)', '120.01');
    expect(screen.getByTestId('passkey-amount-over-balance')).toBeInTheDocument();
    expect(continueButton()).toBeDisabled();
    type('Amount (CHF)', '120');
    expect(screen.queryByTestId('passkey-amount-over-balance')).not.toBeInTheDocument();
    expect(continueButton()).toBeEnabled();
  });

  it('shows a balance that is no whole number of cents rounded down, and that amount can be sent', async () => {
    await renderPanel({ currency: 'CHF', load: valueRoute(), blockchain: 'BitcoinRegtest' }, jest.fn(), '149995');
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    // CHF 119.996: shown as 119.99, never as 120.00 (150 000 sats, more than the balance).
    expect(screen.getByText('Available ≈ CHF 119.99')).toBeInTheDocument();
    type('Amount (CHF)', '119.99');
    expect(screen.queryByTestId('passkey-amount-over-balance')).not.toBeInTheDocument();
    expect(continueButton()).toBeEnabled();
    type('Amount (CHF)', '120');
    expect(screen.getByTestId('passkey-amount-over-balance')).toBeInTheDocument();
    expect(continueButton()).toBeDisabled();
  });

  it('keeps the currencies in the chip when the amount step is left and entered again before the prices arrive', async () => {
    const pending: { currency: string; resolve: (answer: FiatValueAnswer) => void }[] = [];
    const load = jest.fn((sats: string, currency: string) =>
      sats === SATS_PER_BTC
        ? new Promise<FiatValueAnswer>((resolve) => {
            pending.push({ currency, resolve });
          })
        : Promise.resolve({ value: '1.00' }),
    );
    await renderPanel({ currency: 'CHF', load, blockchain: 'BitcoinRegtest' });
    await openAmount();
    // Change goes back to the address; entering it again opens the amount step anew.
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    await act(async () => undefined);
    await openAmount();
    await act(async () => {
      for (const { currency, resolve } of pending) resolve({ value: PRICES[currency.toUpperCase() as WalletCurrency] });
    });
    expect(load.mock.calls.filter(([sats]) => sats === SATS_PER_BTC)).toHaveLength(3);
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    fireEvent.click(chip('CHF, switch to EUR'));
    fireEvent.click(chip('EUR, switch to USD'));
    expect(chip('USD, switch to BTC')).toBeInTheDocument();
  });

  // wallet-api sends no event for a new price or fee, but asks its clients to load everything again on every `ready`.
  describe('with a new live version', () => {
    let fees = FEES;
    let price = '80000';
    let feesRefused = false;
    let currency: WalletCurrency = 'CHF';
    let load = async (): Promise<FiatValueAnswer> => ({ value: price });
    const panel = (live: number, send: SendPayment) => (
      <PasskeySendPanel
        live={live}
        estimatesInReview
        loadFees={async () => {
          if (feesRefused) throw new Error('FeeEstimatesStale');
          return fees;
        }}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        availableSats="150000"
        fiat={{ currency, load, blockchain: 'BitcoinRegtest' }}
      />
    );

    beforeEach(() => {
      fees = FEES;
      price = '80000';
      currency = 'CHF';
      load = async () => ({ value: price });
      feesRefused = false;
    });

    async function open(send: SendPayment = jest.fn()) {
      const { rerender } = render(panel(0, send));
      await act(async () => undefined);
      await openAmount();
      return (live: number) => act(async () => rerender(panel(live, send)));
    }

    it('converts at the new price, and never moves an amount that is typed in a currency', async () => {
      const next = await open();
      fireEvent.click(chip('BTC, switch to sats'));
      fireEvent.click(chip('sats, switch to CHF'));
      price = '100000';
      await next(1);
      type('Amount (CHF)', '10');
      expect(screen.getByTestId('passkey-amount-btc')).toHaveTextContent(/^0\.0001 BTC$/);
      price = '50000';
      await next(2);
      expect(screen.getByTestId('passkey-amount-btc')).toHaveTextContent(/^0\.0001 BTC$/);
      await act(async () => type('Amount (CHF)', ''));
      type('Amount (CHF)', '10');
      expect(screen.getByTestId('passkey-amount-btc')).toHaveTextContent(/^0\.0002 BTC$/);
    });

    it('shows the new fee estimates in the open review, and keeps the prepared payment and its fee', async () => {
      const send = reviewingSend();
      const next = await open(send);
      type('Amount (BTC)', '0.00015');
      fireEvent.click(continueButton());
      const review = await screen.findByTestId('passkey-send-review');
      const fast = () => within(review).getByRole('button', { name: /^Fast/ });
      expect(fast()).toHaveTextContent('9 sat/vB');
      fees = { rates: { fast: 20, normal: 12, slow: 2 } };
      await next(1);
      expect(fast()).toHaveTextContent('20 sat/vB');
      feesRefused = true;
      await next(2);
      expect(fast()).toHaveTextContent('20 sat/vB');
      expect(review).toHaveTextContent('Network fee141 sats');
      expect(send).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    });

    it('keeps the rate the payment was prepared at on its option, says the new estimate and prepares anew with it', async () => {
      // wallet-api prepares at its estimate of that moment.
      const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>((input, confirm) =>
        reviewingSend({ ...REVIEW, feeRate: fees.rates.normal })(input, confirm),
      );
      const next = await open(send);
      type('Amount (BTC)', '0.00015');
      fireEvent.click(continueButton());
      const review = await screen.findByTestId('passkey-send-review');
      const normal = () => within(review).getByRole('button', { name: /^Normal/ });
      const note = () => screen.queryByTestId('passkey-send-fee-changed');
      expect(normal()).toHaveAttribute('aria-pressed', 'true');
      expect(note()).not.toBeInTheDocument();
      // Nothing changed: the option of the payment prepares nothing.
      await act(async () => fireEvent.click(normal()));
      expect(send).toHaveBeenCalledTimes(1);

      fees = { rates: { fast: 9, normal: 12, slow: 1 } };
      await next(1);
      expect(normal()).toHaveTextContent('4 sat/vB');
      expect(note()).toHaveTextContent('The estimate for Normal is now 12 sat/vB. Choose Normal again to use it.');
      // An estimate that comes back leaves nothing to say.
      fees = FEES;
      await next(2);
      expect(note()).not.toBeInTheDocument();
      fees = { rates: { fast: 9, normal: 12, slow: 1 } };
      await next(3);

      await act(async () => fireEvent.click(normal()));
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ feeRate: 'normal' }), expect.any(Function));
      expect(normal()).toHaveTextContent('12 sat/vB');
      expect(note()).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    });

    it('shows the rate the payment itself pays when it was prepared without estimates', async () => {
      feesRefused = true;
      const next = await open(reviewingSend());
      type('Amount (BTC)', '0.00015');
      fireEvent.click(continueButton());
      const review = await screen.findByTestId('passkey-send-review');
      feesRefused = false;
      fees = { rates: { fast: 9, normal: 12, slow: 1 } };
      await next(1);
      expect(within(review).getByRole('button', { name: /^Normal/ })).toHaveTextContent('4 sat/vB');
      expect(screen.getByTestId('passkey-send-fee-changed')).toHaveTextContent('12 sat/vB');
    });

    it('asks the value of the same amount again at once, and shows the one before until the answer', async () => {
      const next = await open();
      type('Amount (BTC)', '0.00015');
      price = '12.00';
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, FIAT_VALUE_DEBOUNCE_MS + 50));
      });
      expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('12.00');
      const answers: ((answer: FiatValueAnswer) => void)[] = [];
      load = () => new Promise((resolve) => answers.push(resolve));
      await next(1);
      expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('12.00');
      await act(async () => answers.forEach((resolve) => resolve({ value: '15.00' })));
      expect(screen.getByTestId('passkey-amount-fiat')).toHaveTextContent('15.00');
    });

    // Another session changes the display currency: the typed amount stays in the currency it stands in.
    it('keeps the unit of an amount that is typed in a currency when the display currency changes', async () => {
      const next = await open();
      fireEvent.click(chip('BTC, switch to sats'));
      fireEvent.click(chip('sats, switch to CHF'));
      type('Amount (CHF)', '10');
      currency = 'EUR';
      await next(1);
      expect(field('Amount (CHF)')).toHaveValue('10');
      expect(screen.getByTestId('passkey-amount-btc')).toHaveTextContent(/^0\.000125 BTC$/);
      expect(chip('CHF, switch to USD')).toBeInTheDocument();
    });

    it('takes back that no estimates are available', async () => {
      feesRefused = true;
      const next = await open();
      expect(screen.getByText('Fee estimates are not available.')).toBeInTheDocument();
      feesRefused = false;
      await next(1);
      expect(screen.queryByText('Fee estimates are not available.')).not.toBeInTheDocument();
    });

    it('keeps the fees asked for last when the answers overtake each other', async () => {
      const answers: ((next: typeof FEES) => void)[] = [];
      const loadFees = () => new Promise<typeof FEES>((resolve) => answers.push(resolve));
      const view = (live: number) => (
        <PasskeySendPanel
          live={live}
          estimatesInReview
          loadFees={loadFees}
          send={send}
          onDone={jest.fn()}
          network="regtest"
        />
      );
      const send = reviewingSend();
      const { rerender } = render(view(0));
      rerender(view(1));
      await act(async () => answers[1]({ rates: { fast: 20, normal: 12, slow: 2 } }));
      await act(async () => answers[0](FEES));
      await openAmount();
      type('Amount (BTC)', '0.00015');
      fireEvent.click(continueButton());
      const review = await screen.findByTestId('passkey-send-review');
      expect(within(review).getByRole('button', { name: /^Fast/ })).toHaveTextContent('20 sat/vB');
    });
  });

  it('sends everything in fiat as in BTC', async () => {
    const send = reviewingSend();
    await renderPanel({ currency: 'CHF', load: valueRoute(), blockchain: 'BitcoinRegtest' }, send);
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    type('Amount (CHF)', '500');
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    expect(screen.getByText('The network fee is taken from the amount.')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-amount-over-balance')).not.toBeInTheDocument();
    fireEvent.click(continueButton());
    await screen.findByTestId('passkey-send-review');
    expect(send).toHaveBeenCalledWith(
      { destination: ADDR, amount: 'max', feeRate: 'normal', unit: 'btc' },
      expect.any(Function),
    );
  });

  it("marks the BTC of a fiat amount at a test network's price as a test value", async () => {
    await renderPanel({ currency: 'CHF', load: valueRoute([], true), blockchain: 'BitcoinRegtest' });
    await openAmount();
    fireEvent.click(chip('BTC, switch to sats'));
    fireEvent.click(chip('sats, switch to CHF'));
    type('Amount (CHF)', '12');
    expect(screen.getByTestId('passkey-amount-btc-test')).toHaveTextContent('Test value at the Bitcoin price');
  });
});
