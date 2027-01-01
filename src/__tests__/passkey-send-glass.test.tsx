// Send in the glass design (passkey-send-glass.tsx, the glass branches of passkey-transfer.tsx): the form with the cards
// "You send" and "To", the review with its cards and the highlighted total, and the result.
const mockCopy = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../components/payment/qr-code', () => ({ QrBasic: () => null }));
// The payment the page follows after its submit (passkey-payment-status.ts, with its own test).
let mockRow: Record<string, unknown> | undefined;
jest.mock('../components/home/wallet/passkey-payment-status', () => ({
  useSubmittedPayment: (txid: string | undefined) => txid && mockRow,
}));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));
jest.mock('../components/home/wallet/passkey-scanned-destination', () => ({
  DESTINATION_NOT_SCANNED: 'The server named another destination.',
  bindScannedDestination: (_input: string, answer: { kind: string; normalized: string; amountSats?: number }) => ({
    paid: { kind: answer.kind, address: answer.normalized },
    uriAmountSats: answer.amountSats,
  }),
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { SendFiat } from '../components/home/wallet/passkey-fiat-value';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { CLIPBOARD_EMPTY, CLIPBOARD_REFUSED, PasskeySendForm } from '../components/home/wallet/passkey-send-glass';
import { preloadSendGlass } from '../components/home/wallet/passkey-send-views';
import {
  AMOUNT_FROM_CODE,
  PasskeySendPanel,
  SEND_FALLBACK_TITLE,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';
import { SendPageStepContext } from '../components/home/wallet/passkey-wallet-page';
import { FeatureFlags } from '../config/feature-flags';

type Panel = Parameters<typeof PasskeySendPanel>[0];

const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const OTHER = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080';
const TXID = 'ab'.repeat(32);
const REVIEW: SendReview = { destination: ADDR, amount: 15000, fee: 282, feeRate: 2, change: 1 };
const PRICES: Record<string, string> = { chf: '80000', eur: '74000', usd: '90000' };
const value = (sats: string, currency: string) => ((Number(sats) * Number(PRICES[currency])) / 1e8).toFixed(2);

const flags = {
  walletBtcAmount: FeatureFlags.walletBtcAmount,
  walletCustomFee: FeatureFlags.walletCustomFee,
  walletFiatAmount: FeatureFlags.walletFiatAmount,
  walletFiatValues: FeatureFlags.walletFiatValues,
};
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const setClipboard = (parts: object) =>
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mockCopy, ...parts } });

beforeAll(preloadSendGlass);
beforeEach(() => {
  Object.assign(FeatureFlags, { walletBtcAmount: true, walletFiatAmount: true, walletFiatValues: true });
  mockCopy.mockReset().mockResolvedValue(undefined);
  mockRow = undefined;
});
afterAll(() => {
  Object.assign(FeatureFlags, flags);
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

const chf = (more: object = {}): SendFiat => ({
  currency: 'CHF',
  load: jest.fn(async (sats: string, currency: string) => ({ value: value(sats, currency), ...more })),
  blockchain: 'BitcoinRegtest',
});

// Asks for the confirmation of `review` and pays once it is given.
const pays = (review: SendReview = REVIEW, result: object = {}) =>
  jest.fn(async (_input: unknown, confirm: (shown: SendReview) => Promise<boolean>) => {
    if (!(await confirm(review))) return new Promise<never>(() => undefined);
    return { txid: TXID, ...result };
  });

async function open(extra: Partial<Panel> = {}) {
  const send = pays();
  const onFit = jest.fn();
  const panel = (more: Partial<Panel> = {}) => (
    <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
      <PasskeySendPanel
        form
        loadFees={async () => ({ rates: { fast: 3, normal: 2, slow: 1 } })}
        send={send}
        onDone={jest.fn()}
        onFit={onFit}
        network="regtest"
        availableSats="150000"
        {...extra}
        {...more}
      />
    </GlassDesignContext.Provider>
  );
  const view = render(panel());
  await act(async () => undefined);
  return { ...view, send, onFit, again: (more: Partial<Panel>) => act(async () => view.rerender(panel(more))) };
}

const amount = () => screen.getByRole('textbox', { name: /^Amount/ }) as HTMLInputElement;
const ADDRESS_FIELD = /^(Bitcoin address|Address or invoice)$/;
const address = () => screen.getByRole('textbox', { name: ADDRESS_FIELD });
const amountNote = () => screen.getByTestId('passkey-send-amount-note');
const addressNote = () => screen.getByTestId('passkey-send-address-note');
const type = (field: HTMLElement, text: string) =>
  act(async () => void fireEvent.change(field, { target: { value: text } }));
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));
const enter = async (text: string) => {
  await type(address(), text);
  // A whole address is taken over while it is typed.
  const field = screen.queryByRole('textbox', { name: ADDRESS_FIELD });
  if (field) await act(async () => void fireEvent.keyDown(field, { key: 'Enter' }));
};

// The first case of the file: no page of a send was rendered before it.
it('shows the form at once when the preload brought its code', async () => {
  const shown = open();
  expect(screen.getByTestId('passkey-send-form')).toBeInTheDocument();
  expect(screen.queryByTestId('passkey-send-code-pending')).toBeNull();
  await shown;
});

describe('the form', () => {
  it('opens on both cards without the camera and leads on only with an amount and an address', async () => {
    const { onFit } = await open();
    expect(screen.queryByTestId('passkey-send-camera')).toBeNull();
    expect(onFit).toHaveBeenLastCalledWith(true);
    expect(amountNote()).toBeEmptyDOMElement();
    expect(addressNote()).toBeEmptyDOMElement();
    expect(screen.getByTestId('passkey-send-available')).toHaveTextContent('Available 0.0015 BTC');
    const next = () => screen.getByRole('button', { name: 'Continue to review' });
    expect(next()).toBeDisabled();
    await type(amount(), '0.00015');
    expect(amountNote()).toBeEmptyDOMElement();
    expect(next()).toBeDisabled();
    await enter('nonsense');
    expect(next()).toBeDisabled();
    // A whole address is taken over while it is typed: nothing has to be left or confirmed first.
    await type(address(), ADDR);
    expect(screen.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', ADDR);
    expect(next()).toBeEnabled();
    await type(amount(), '');
    expect(next()).toBeDisabled();
  });

  it('names a wallet without a balance and leads to Receive in the place of Send everything', async () => {
    const onReceive = jest.fn();
    const { send, again } = await open({ availableSats: '0', onReceive });
    expect(amountNote()).toHaveTextContent('You have no balance yet');
    expect(screen.queryByTestId('passkey-send-available')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send everything' })).toBeNull();
    await enter(ADDR);
    await type(amount(), '0.0005');
    expect(amountNote()).toHaveTextContent('You have no balance yet');
    expect(screen.getByRole('button', { name: 'Continue to review' })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
    await press('Receive or buy');
    expect(onReceive).toHaveBeenCalledTimes(1);

    // An amount arrives.
    await again({ availableSats: '150000', onReceive: undefined });
    expect(amountNote()).toBeEmptyDOMElement();
    expect(screen.getByTestId('passkey-send-available')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send everything' })).toBeEnabled();
  });

  it('explains an amount that cannot be sent', async () => {
    const { send } = await open({ fiat: chf() });
    await enter(ADDR);
    await type(amount(), 'abc');
    expect(amountNote()).toHaveTextContent('Enter an amount');
    await type(amount(), '0.0016');
    expect(amountNote()).toHaveTextContent("You don't have that much available");
    await type(amount(), '0.00000001');
    expect(amountNote()).toHaveTextContent('0.00000294 BTC');
    // Zero is no amount, not one that is too small.
    await type(amount(), '0');
    expect(amountNote()).toHaveTextContent('Enter an amount');
    expect(screen.getByRole('button', { name: 'Continue to review' })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
  });

  it('recognises an address when the field is left, says why it does not, and takes another one', async () => {
    await open();
    await type(address(), 'nonsense');
    expect(addressNote()).toBeEmptyDOMElement();
    await act(async () => void fireEvent.blur(address()));
    expect(addressNote()).toHaveTextContent('This is not a valid Bitcoin address.');
    // Leaving the field again asks nothing new; another text takes the reason away.
    await act(async () => void fireEvent.blur(address()));
    await type(address(), '   ');
    expect(addressNote()).toBeEmptyDOMElement();
    await act(async () => void fireEvent.blur(address()));
    expect(address()).toHaveValue('');
    fireEvent.keyDown(address(), { key: 'a' });

    await enter(ADDR);
    expect(screen.queryByRole('textbox', { name: 'Bitcoin address' })).toBeNull();
    expect(screen.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', ADDR);
    expect(screen.getByRole('img', { name: 'Address recognised' })).toBeInTheDocument();
    // The line that names it announces itself; the focus stays where it is.
    expect(within(screen.getByRole('status')).getByTestId('passkey-send-recipient')).toBeInTheDocument();
    await press('Change');
    expect(address()).toHaveValue('');
    expect(address()).toHaveFocus();
  });

  it('acts on the first press of Paste and Scan while the address field still has the focus', async () => {
    setClipboard({ readText: jest.fn().mockResolvedValue(ADDR) });
    await open();
    for (const name of ['Paste', 'Scan']) {
      // fireEvent answers false for a press that was prevented: the field keeps the focus and checks nothing yet.
      expect(fireEvent.mouseDown(screen.getByRole('button', { name }))).toBe(false);
    }
    expect(fireEvent.mouseDown(address())).toBe(true);
    await press('Paste');
    expect(screen.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', ADDR);
  });

  it('pastes from the clipboard and says what to do when it is empty or refused', async () => {
    const readText = jest.fn().mockResolvedValue('  ');
    setClipboard({ readText });
    await open();
    await press('Paste');
    expect(addressNote()).toHaveTextContent(CLIPBOARD_EMPTY);
    expect(address()).toHaveFocus();
    // Leaving the empty field takes the note not away.
    await act(async () => void fireEvent.blur(address()));
    expect(addressNote()).toHaveTextContent(CLIPBOARD_EMPTY);
    readText.mockRejectedValue(new Error('refused'));
    await press('Paste');
    expect(addressNote()).toHaveTextContent(CLIPBOARD_REFUSED);
    await type(address(), 'b');
    expect(addressNote()).toBeEmptyDOMElement();
    readText.mockResolvedValue(` bitcoin:${ADDR}?amount=0.00015 `);
    await press('Paste');
    expect(screen.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', ADDR);
    expect(amount()).toHaveValue('0.00015');
  });

  it('takes a text pasted into the field at once, and a late clipboard answer changes nothing', async () => {
    let answer: (text: string) => void = () => undefined;
    setClipboard({ readText: () => new Promise<string>((resolve) => (answer = resolve)) });
    const { unmount } = await open();
    await act(async () => void fireEvent.paste(address(), { clipboardData: { getData: () => ADDR } }));
    expect(screen.getByTestId('passkey-send-recipient')).toBeInTheDocument();
    await press('Change');
    await press('Paste');
    unmount();
    await act(async () => answer(ADDR));
    expect(screen.queryByTestId('passkey-send-recipient')).toBeNull();
  });

  it('keeps the newer address when an older clipboard answer arrives late', async () => {
    let answer: (text: string) => void = () => undefined;
    setClipboard({ readText: () => new Promise<string>((resolve) => (answer = resolve)) });
    await open();
    await press('Paste');
    await type(address(), ADDR);
    expect(screen.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', ADDR);
    await act(async () => answer(`bitcoin:${OTHER}?amount=0.0007`));
    expect(screen.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', ADDR);
    expect(amount()).toHaveValue('');
  });

  it.each([
    ['another address', (resolve: (text: string) => void) => resolve(OTHER)],
    ['an empty text', (resolve: (text: string) => void) => resolve(' ')],
    ['a refusal', (_: (text: string) => void, reject: (error: Error) => void) => reject(new Error('refused'))],
  ])('leaves the field alone when the clipboard answers with %s after it was changed', async (_, settle) => {
    let end = () => undefined as void;
    setClipboard({ readText: () => new Promise<string>((resolve, reject) => (end = () => settle(resolve, reject))) });
    await open();
    await press('Paste');
    await type(address(), 'bcrt1');
    await act(async () => end());
    expect(address()).toHaveValue('bcrt1');
    expect(addressNote()).toBeEmptyDOMElement();
  });

  it.each(['checking', 'busy'])('takes no clipboard answer while the form is %s', async (state) => {
    const onEnter = jest.fn();
    let answer: (text: string) => void = () => undefined;
    setClipboard({ readText: () => new Promise<string>((resolve) => (answer = resolve)) });
    const form = (on: boolean) => (
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeySendForm
          amount={{ label: 'Amount', value: '', unit: 'BTC', units: [], missing: true, max: false } as never}
          address={{ label: 'Bitcoin address', recognised: '', checking: on && state === 'checking', onEnter } as never}
          busy={on && state === 'busy'}
          onContinue={jest.fn()}
        />
      </GlassDesignContext.Provider>
    );
    const view = render(form(false));
    await press('Paste');
    view.rerender(form(true));
    await act(async () => answer(OTHER));
    expect(onEnter).not.toHaveBeenCalled();
    expect(address()).toHaveValue('');
  });

  it('sends the amount and the address typed into the form', async () => {
    const { send } = await open();
    await type(amount(), '0.00015');
    await type(address(), ADDR);
    expect(screen.getByTestId('passkey-send-recipient')).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    await press('Continue to review');
    expect(send).toHaveBeenCalledWith(
      { destination: ADDR, amount: '15000', feeRate: 'fast', unit: 'btc' },
      expect.any(Function),
    );
  });

  it('sends everything: the balance shows in the field, until it is changed', async () => {
    const { send } = await open({ fiat: chf() });
    await enter(ADDR);
    await press('Send everything');
    expect(amount()).toHaveValue('0.0015');
    expect(screen.getByRole('button', { name: 'Send everything' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('The network fee is taken from the amount.')).toBeInTheDocument();
    // A second press takes it back.
    await press('Send everything');
    expect(screen.getByRole('button', { name: 'Send everything' })).toHaveAttribute('aria-pressed', 'false');
    expect(amount()).toHaveValue('');
    await press('Send everything');
    expect(await screen.findByTestId('passkey-amount-fiat')).toHaveTextContent('≈ CHF 120.00');
    await press('CHF');
    expect(amount()).toHaveValue('120.00');
    expect(screen.getByTestId('passkey-amount-btc')).toHaveTextContent('≈ 0.0015 BTC');
    await press('Continue to review');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ amount: 'max' }), expect.any(Function));
  });

  it('switches between BTC and the display currency and sends the same sats', async () => {
    const { send } = await open({ fiat: chf({ testValue: true, stale: true }) });
    const units = within(screen.getByTestId('passkey-send-unit')).getAllByRole('button');
    expect(units.map((unit) => unit.textContent)).toEqual(['BTC', 'CHF']);
    expect(screen.getByText('≈ CHF 0.00')).toBeInTheDocument();
    await enter(ADDR);
    await type(amount(), '0.00015');
    await press('CHF');
    expect(amount()).toHaveAccessibleName('Amount (CHF)');
    expect(amount()).toHaveValue('12.00');
    expect(screen.getByTestId('passkey-send-available')).toHaveTextContent('CHF 120.00');
    expect(screen.getByTestId('passkey-amount-btc')).toHaveTextContent('≈ 0.00015 BTC');
    expect(screen.getByTestId('passkey-amount-btc')).toHaveTextContent('Prices are not current.');
    await press('BTC');
    expect(amount()).toHaveValue('0.00015');
    await press('Continue to review');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ amount: '15000' }), expect.any(Function));
  });

  it('offers no currency without a price and no choice without the value route', async () => {
    const view = await open({ fiat: { ...chf(), load: () => new Promise(() => undefined) } });
    for (const unit of within(screen.getByTestId('passkey-send-unit')).getAllByRole('button')) {
      expect(unit).toBeDisabled();
    }
    // The line of the value keeps its height while the answer is on its way.
    await type(amount(), '0.0001');
    expect(screen.queryByTestId('passkey-amount-fiat')).toBeNull();
    view.unmount();
    await open({ availableSats: undefined });
    expect(screen.queryByTestId('passkey-send-unit')).toBeNull();
    expect(screen.queryByTestId('passkey-send-available')).toBeNull();
  });

  it('names no value for everything while the balance is not known', async () => {
    await open({ fiat: chf(), availableSats: undefined });
    expect(amount()).toHaveAccessibleName('Amount (BTC)');
    expect(screen.getByText('≈ CHF 0.00')).toBeInTheDocument();
    await press('Send everything');
    expect(amount()).toHaveValue('');
    expect(screen.queryByText('≈ CHF 0.00')).toBeNull();
  });

  it('names no BTC for everything while the balance is not known', async () => {
    await open({ fiat: chf(), availableSats: undefined });
    await act(async () => void fireEvent.click(within(screen.getByTestId('passkey-send-unit')).getByText('CHF')));
    expect(screen.getByTestId('passkey-amount-btc')).toHaveTextContent('≈ 0 BTC');
    await press('Send everything');
    expect(screen.getByTestId('passkey-amount-btc').textContent?.trim()).toBe('');
  });

  it('names an invoice at the field only while the wallet pays over Lightning', async () => {
    const { again } = await open();
    expect(address()).toHaveAccessibleName('Bitcoin address');
    await again({ lightning: () => null });
    expect(address()).toHaveAccessibleName('Address or invoice');
    expect(address()).toHaveAttribute('placeholder', 'Address or invoice');
  });

  it('counts in sats where BTC amounts are off', async () => {
    FeatureFlags.walletBtcAmount = false;
    await open();
    expect(amount()).toHaveAccessibleName('Amount (sats)');
    expect(amount()).toHaveAttribute('inputmode', 'numeric');
    expect(screen.getByTestId('passkey-send-available')).toHaveTextContent('Available 150000 sats');
  });

  it('waits for the check of wallet-api and fills in the amount of the code', async () => {
    let answer: (destination: unknown) => void = () => undefined;
    await open({
      checkDestination: () => new Promise((resolve) => (answer = resolve as typeof answer)),
      lightning: () => null,
    });
    await enter('any code');
    expect(screen.getByTestId('passkey-send-checking')).toBeInTheDocument();
    expect(address()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Continue to review' })).toBeDisabled();
    await act(async () =>
      answer({
        kind: 'bitcoinAddress',
        family: 'bitcoin',
        normalized: ADDR,
        amountSats: 10000,
        fallback: { from: 'lightning', reason: 'expired' },
      }),
    );
    expect(amount()).toHaveValue('0.0001');
    expect(screen.getByText(AMOUNT_FROM_CODE)).toBeInTheDocument();
    expect(screen.getByTestId('passkey-send-fallback')).toHaveTextContent(SEND_FALLBACK_TITLE);
    await press('Change');
    expect(screen.queryByTestId('passkey-send-fallback')).toBeNull();
  });

  it.each<[string, () => Promise<unknown>, string]>([
    ['amount', () => type(amount(), '0.00015'), '0.00015'],
    ['unit', () => press('CHF'), ''],
    ['choice of everything', () => press('Send everything'), '0.0015'],
  ])('keeps the %s changed while the code is checked', async (_name, change, shown) => {
    let answer: (destination: unknown) => void = () => undefined;
    await open({
      fiat: chf(),
      checkDestination: () => new Promise((resolve) => (answer = resolve as typeof answer)),
    });
    await enter(`bitcoin:${ADDR}?amount=0.0001`);
    await change();
    await act(async () => answer({ kind: 'bitcoinAddress', family: 'bitcoin', normalized: ADDR, amountSats: 10000 }));
    expect(screen.getByTestId('passkey-send-recipient')).toBeInTheDocument();
    expect(amount()).toHaveValue(shown);
    expect(screen.queryByText(AMOUNT_FROM_CODE)).toBeNull();
  });

  it('takes an amount typed again at its price, not the sats of the last switch', async () => {
    const { send } = await open({ fiat: chf() });
    await enter(ADDR);
    // 15001 sats show as CHF 12.00, which are 15000 sats once the visitor types them.
    await type(amount(), '0.00015001');
    await press('CHF');
    expect(amount()).toHaveValue('12.00');
    await type(amount(), '');
    await type(amount(), '12.00');
    await press('Continue to review');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ amount: '15000' }), expect.any(Function));
  });

  it('leads into the Lightning view only while no payment is prepared', async () => {
    const show = jest.fn();
    const hint = () => screen.getByRole('button', { name: 'Show' });
    await open({
      send: jest.fn(() => new Promise<never>(() => undefined)),
      lightning: () => null,
      lightningOpen: () => <button onClick={show}>Show</button>,
    });
    await enter(ADDR);
    await type(amount(), '0.00015');
    expect(hint()).toBeEnabled();
    await press('Continue to review');
    expect(hint()).toBeDisabled();
  });

  it('leads a Lightning code into its view, and back to the form', async () => {
    const lightning = (destination: { normalized: string } | undefined, back: () => void): ReactNode => (
      <button type="button" onClick={back}>{`Lightning ${destination?.normalized ?? 'unfinished'}`}</button>
    );
    const checkDestination = async () => ({ kind: 'bolt11', family: 'spark', normalized: 'lnbcrt1' }) as never;
    const { onFit, again } = await open({
      checkDestination,
      lightningOpen: (show) => (
        <button type="button" onClick={show}>
          Unfinished payment
        </button>
      ),
      lightningResume: true,
    });
    await again({ lightning });
    await press('Lightning unfinished');
    expect(screen.getByTestId('passkey-send-form')).toBeInTheDocument();
    await enter('lnbcrt1');
    expect(onFit).toHaveBeenLastCalledWith(false);
    await press('Lightning lnbcrt1');
    expect(screen.getByTestId('passkey-send-form')).toBeInTheDocument();
    await press('Unfinished payment');
    expect(screen.getByRole('button', { name: 'Lightning unfinished' })).toBeInTheDocument();
  });

  it('opens the camera without tiles, which leads back to the form where it cannot scan', async () => {
    await open();
    await press('Scan');
    expect(screen.getByTestId('passkey-send-camera')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Paste' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Enter address' }));
    expect(screen.getByTestId('passkey-send-form')).toBeInTheDocument();
  });

  it('names the camera Scan and leads back from it to the form, and from the form to the page before', async () => {
    const setBack = jest.fn();
    const report = jest.fn();
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <SendPageStepContext.Provider value={{ report, setBack, setBusy: jest.fn() } as never}>
          <PasskeySendPanel form loadFees={async () => ({ rates: {} }) as never} send={pays()} onDone={jest.fn()} />
        </SendPageStepContext.Provider>
      </GlassDesignContext.Provider>,
    );
    await act(async () => undefined);
    expect(setBack).toHaveBeenLastCalledWith(undefined);
    await press('Scan');
    expect(report).toHaveBeenLastCalledWith('Scan', expect.anything());
    await act(async () => (setBack.mock.calls.at(-1)?.[0] as () => void)());
    expect(screen.getByTestId('passkey-send-form')).toBeInTheDocument();
  });

  describe('after Back while wallet-api still checks the scanned code', () => {
    const detector = Object.getOwnPropertyDescriptor(globalThis, 'BarcodeDetector');
    const devices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    const secure = Object.getOwnPropertyDescriptor(globalThis, 'isSecureContext');
    const restore = (target: object, name: string, before?: PropertyDescriptor) =>
      before ? Object.defineProperty(target, name, before) : Reflect.deleteProperty(target, name);

    beforeEach(() => {
      class Detector {
        static getSupportedFormats = async () => ['qr_code'];
        detect = async () => [{ rawValue: 'any code' }];
      }
      const getUserMedia = async () => ({ getTracks: () => [{ stop: jest.fn() }] });
      Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
      Object.defineProperty(globalThis, 'isSecureContext', { configurable: true, value: true });
      jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    });
    afterEach(() => {
      restore(globalThis, 'BarcodeDetector', detector);
      restore(navigator, 'mediaDevices', devices);
      restore(globalThis, 'isSecureContext', secure);
      jest.restoreAllMocks();
    });

    // The form with an amount, then the camera, which reads a code whose check is on its way.
    async function leave() {
      const setBack = jest.fn();
      const answers: { resolve: (destination: unknown) => void; reject: (error: unknown) => void }[] = [];
      render(
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <SendPageStepContext.Provider value={{ report: jest.fn(), setBack, setBusy: jest.fn() } as never}>
            <PasskeySendPanel
              form
              loadFees={async () => ({ rates: {} }) as never}
              send={pays()}
              onDone={jest.fn()}
              network="regtest"
              availableSats="150000"
              checkDestination={() => new Promise((resolve, reject) => answers.push({ resolve, reject } as never))}
              lightning={() => <p>Lightning view</p>}
            />
          </SendPageStepContext.Provider>
        </GlassDesignContext.Provider>,
      );
      await act(async () => undefined);
      await type(amount(), '0.0002');
      await press('Scan');
      expect(await screen.findByTestId('passkey-send-checking')).toBeInTheDocument();
      expect(answers).toHaveLength(1);
      await act(async () => (setBack.mock.calls.at(-1)?.[0] as () => void)());
      return answers[0];
    }

    const unchanged = () => {
      expect(screen.getByTestId('passkey-send-form')).toBeInTheDocument();
      expect(amount()).toHaveValue('0.0002');
      expect(address()).toHaveValue('');
      expect(address()).toBeEnabled();
      expect(screen.queryByTestId('passkey-send-checking')).toBeNull();
      expect(screen.queryByText('Lightning view')).toBeNull();
    };

    it.each([
      ['an address with an amount', { kind: 'bitcoinAddress', family: 'bitcoin', normalized: ADDR, amountSats: 10000 }],
      ['a Lightning code', { kind: 'bolt11', family: 'spark', normalized: 'lnbcrt1' }],
    ])('takes nothing of %s', async (_what, destination) => {
      const answer = await leave();
      unchanged();
      await act(async () => answer.resolve(destination));
      unchanged();
    });

    it('shows no error of the code', async () => {
      const answer = await leave();
      await act(async () => answer.reject(new Error('refused')));
      unchanged();
      expect(addressNote()).toBeEmptyDOMElement();
    });
  });

  // The kit hides `wtk-optional` on its compact steps; the reason of the amount is no such part.
  it.each(['0', '1', '2', '3', '4'])('says on density step %s that the fee is taken from the amount', async (step) => {
    const style = document.createElement('style');
    // The rule of wallet-trade-kit.css.
    style.textContent = ['2', '3', '4']
      .map((compact) => `.wtk-fit[data-density='${compact}'] .wtk-optional { display: none !important; }`)
      .join('\n');
    document.head.append(style);
    try {
      await open();
      await press('Send everything');
      screen.getByTestId('passkey-send-form').dataset.density = step;
      expect(screen.getByText('The network fee is taken from the amount.')).toBeVisible();
    } finally {
      style.remove();
    }
  });
});

describe('the focus on the way back to the form', () => {
  it('opens without the keyboard, and returns from the camera to the amount', async () => {
    const setBack = jest.fn();
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <SendPageStepContext.Provider value={{ report: jest.fn(), setBack, setBusy: jest.fn() } as never}>
          <PasskeySendPanel form loadFees={async () => undefined} send={pays()} onDone={jest.fn()} network="regtest" />
        </SendPageStepContext.Provider>
      </GlassDesignContext.Provider>,
    );
    await act(async () => undefined);
    expect(document.body).toHaveFocus();
    await press('Scan');
    await act(async () => (setBack.mock.calls.at(-1)?.[0] as () => void)());
    expect(amount()).toHaveFocus();
  });
});

describe('review and result', () => {
  const toReview = async (extra: Partial<Panel> = {}) => {
    const view = await open(extra);
    await enter(ADDR);
    await type(amount(), '0.00015');
    await press('Continue to review');
    return view;
  };

  it('shows amount, whole address, the fee with its value and no total of its own, then the result', async () => {
    const fiat = { chf: { amount: '12.00', fee: '0.23' }, sourceTime: '2026-12-01T00:00:00Z', stale: false };
    await toReview({ send: pays({ ...REVIEW, fiat } as never, { alreadySubmitted: true }), fiat: chf() });
    const review = screen.getByTestId('passkey-send-review');
    expect(within(review).getByTestId('passkey-review-amount')).toHaveTextContent('0.00015 BTC');
    expect(within(review).getByTestId('passkey-review-fiat')).toHaveTextContent('≈ CHF 12.00');
    expect(within(review).getByRole('group', { name: ADDR })).toHaveAttribute('data-testid', 'passkey-review-to');
    expect(within(review).getByTestId('passkey-review-fee')).toHaveTextContent('0.00000282 BTC');
    expect(within(review).getByText('≈ CHF 0.23')).toBeInTheDocument();
    expect(review).not.toHaveTextContent('0.00015282');
    expect(within(review).getByRole('button', { name: /Fast/ })).toHaveAttribute('aria-pressed', 'true');
    // The one way back is the page bar's.
    expect(within(review).queryByRole('button', { name: 'Back' })).toBeNull();

    await press('Confirm and send');
    expect(screen.getByRole('status')).toHaveTextContent('Payment sent');
    expect(screen.getByRole('heading', { name: 'Payment sent' })).toHaveFocus();
    expect(screen.getByTestId('passkey-send-done-amount')).toHaveTextContent('0.00015 BTC');
    expect(screen.getByTestId('passkey-send-done-fiat')).toHaveTextContent('≈ CHF 12.00');
    expect(screen.getByText('This payment was already submitted.')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-send-txid')).toHaveAttribute('aria-label', TXID);
    expect(screen.getByText('Waiting for confirmation')).toBeInTheDocument();
  });

  it.each(['Confirmed', null])(
    'says of the sent payment what the view that follows it knows: %s',
    async (sentStatus) => {
      // The account of the open wallet is not asked about a payment its view follows itself.
      mockRow = { txid: TXID, status: 'rejected' };
      await toReview({ sentStatus });
      await press('Confirm and send');
      expect(screen.getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
      expect(screen.queryByText('Waiting for confirmation')).not.toBeInTheDocument();
      expect(screen.queryByText('Status') !== null).toBe(sentStatus !== null);
      expect(screen.queryByText('Confirmed') !== null).toBe(sentStatus !== null);
    },
  );

  it('shows an open outcome that the view which follows the payment knows', async () => {
    const { again } = await toReview({ sentStatus: 'Waiting for confirmation' });
    await press('Confirm and send');
    const done = screen.getByTestId('passkey-send-done');
    expect(within(done).getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    await again({ sentStatus: 'Outcome open' });
    expect(within(done).getByRole('heading', { name: 'Payment sent, outcome open' })).toBeInTheDocument();
    expect(within(done).getByRole('alert')).toHaveTextContent(/It can still be confirmed, so please do not pay again/);
    expect(within(done).getByText('Outcome open')).toBeInTheDocument();
    expect(done.querySelector('.wtk-done-check')).toBeNull();
  });

  it.each([
    ['the network had taken', '2026-12-30T10:00:00.000Z'],
    ['without a known answer of the network', null],
  ])('shows a payment %s and refused later with an open outcome, and offers no new one', async (_name, broadcastAt) => {
    const { again } = await toReview({ send: pays(REVIEW, { alreadySubmitted: true }) });
    mockRow = { txid: TXID, status: broadcastAt ? 'broadcast' : 'queued', broadcastAt };
    await press('Confirm and send');
    const done = screen.getByTestId('passkey-send-done');
    expect(within(done).getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    expect(done.querySelector('.wtk-done-check')).toBeInTheDocument();

    mockRow = { ...mockRow, status: 'rejected' };
    await again({});
    expect(within(done).getByRole('heading', { name: 'Payment sent, outcome open' })).toBeInTheDocument();
    expect(within(done).getByRole('alert')).toHaveTextContent(/It can still be confirmed, so please do not pay again/);
    expect(within(done).getByText('Outcome open')).toBeInTheDocument();
    expect(within(done).queryByText('Refused by the Bitcoin network')).not.toBeInTheDocument();
    expect(done.querySelector('.wtk-done-check')).toBeNull();
    expect(done).not.toHaveTextContent(/already submitted|Waiting for confirmation|Nothing left your wallet/);
    const names = within(done)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(names).toEqual(['Copy address', 'Copy transaction ID', 'Done']);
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
  ])(
    'names a followed payment that is %s (cancellation %j), no longer as waiting',
    async (status, cancellation, shown) => {
      const { again } = await toReview();
      mockRow = { txid: TXID, status: 'broadcast', broadcastAt: '2026-12-30T10:00:00.000Z' };
      await press('Confirm and send');
      const done = screen.getByTestId('passkey-send-done');
      expect(within(done).getByText('Waiting for confirmation')).toBeInTheDocument();

      mockRow = { ...mockRow, status, cancellation };
      await again({});
      // Review 2 at 292cb89e: heading, check mark and status name the same state. A cancellation is the heading itself,
      // without the check mark; a payment whose faster version is in a block stays «Payment sent».
      const cancelled = shown !== 'Confirmed';
      expect(within(done).getAllByText(shown)).toHaveLength(cancelled ? 2 : 1);
      expect(within(done).getByRole('heading')).toHaveTextContent(cancelled ? shown : 'Payment sent');
      expect(within(done).queryAllByText('Payment sent')).toHaveLength(cancelled ? 0 : 1);
      expect(done.querySelectorAll('.wtk-done-check')).toHaveLength(cancelled ? 0 : 1);
      expect(within(done).queryByText(shown === 'Cancelled' ? 'Confirmed' : 'Cancelled')).not.toBeInTheDocument();
      expect(done).not.toHaveTextContent('Waiting for confirmation');
      expect(done).not.toHaveTextContent('Outcome open');
      expect(within(done).queryByRole('alert')).not.toBeInTheDocument();
    },
  );

  // The page's own Back leaves it: no step of this page takes it to the filled form.
  it('keeps no way back to the form while the payment may have been sent', async () => {
    const setBack = jest.fn();
    const failure = Object.assign(new Error('no answer'), { code: 'submit-unknown', prepared: {}, signed: {} });
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <SendPageStepContext.Provider value={{ report: jest.fn(), setBack, setBusy: jest.fn() } as never}>
          <PasskeySendPanel
            form
            loadFees={async () => undefined as never}
            send={pays()}
            resubmit={jest.fn()}
            onDone={jest.fn()}
            network="regtest"
            progress={{
              status: 'failed',
              input: { destination: ADDR, amount: '15000', feeRate: 'normal' },
              review: REVIEW,
              error: 'The payment may have been sent.',
              failure,
            }}
          />
        </SendPageStepContext.Provider>
      </GlassDesignContext.Provider>,
    );
    await act(async () => undefined);
    expect(setBack).toHaveBeenLastCalledWith(undefined);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(screen.queryByTestId('passkey-send-form')).toBeNull();
  });

  it('opens the camera with its own fields for a Lightning payment beside the kept one, never the form', async () => {
    const setBack = jest.fn();
    const failure = Object.assign(new Error('no answer'), { code: 'submit-unknown', prepared: {}, signed: {} });
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <SendPageStepContext.Provider value={{ report: jest.fn(), setBack, setBusy: jest.fn() } as never}>
          <PasskeySendPanel
            form
            loadFees={async () => undefined as never}
            send={pays()}
            resubmit={jest.fn()}
            onDone={jest.fn()}
            network="regtest"
            checkDestination={jest.fn()}
            lightning={() => null}
            progress={{
              status: 'failed',
              input: { destination: ADDR, amount: '15000', feeRate: 'normal' },
              review: REVIEW,
              error: 'The payment may have been sent.',
              failure,
            }}
          />
        </SendPageStepContext.Provider>
      </GlassDesignContext.Provider>,
    );
    await act(async () => undefined);
    await press('Pay with Lightning');
    expect(screen.getByRole('button', { name: 'Paste' })).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-send-form')).toBeNull();
    await act(async () => (setBack.mock.calls.at(-1)?.[0] as () => void)());
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(screen.queryByTestId('passkey-send-form')).toBeNull();
  });

  it('marks the value of the fee while its price is not current', async () => {
    const fiat = { chf: { amount: '12.00', fee: '0.23' }, sourceTime: '2026-12-01T00:00:00Z', stale: true };
    await toReview({ send: pays({ ...REVIEW, fiat } as never), fiat: chf() });
    expect(screen.getByTestId('passkey-send-fee-fiat')).toHaveTextContent('≈ CHF 0.23Prices are not current.');
  });

  it('says on the review that fee estimates are not available', async () => {
    await toReview({
      loadFees: async () => {
        throw new Error('no fees');
      },
    });
    expect(
      within(screen.getByTestId('passkey-send-review')).getByText('Fee estimates are not available.'),
    ).toBeVisible();
  });

  it("asks to apply a rate of one's own before the payment is confirmed", async () => {
    FeatureFlags.walletCustomFee = true;
    await toReview();
    await press('Custom');
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeDisabled();
    const apply = screen.getByRole('button', { name: 'Apply' });
    // The second choice of the page: white, never the blue of the main button.
    expect(apply).toHaveClass('bg-white');
    expect(apply).not.toHaveClass('bg-dfxBlue-800');
  });

  it('copies the whole address and the whole transaction and ends with Done', async () => {
    setClipboard({});
    const onDone = jest.fn();
    await toReview({ onDone });
    await press('Confirm and send');
    expect(screen.queryByTestId('passkey-send-done-fiat')).toBeNull();
    await press('Copy address');
    expect(mockCopy).toHaveBeenLastCalledWith(ADDR);
    expect(screen.getByTestId('passkey-send-copy-status')).toHaveTextContent('Address copied');
    await press('Copy transaction ID');
    expect(mockCopy).toHaveBeenLastCalledWith(TXID);
    await press('Done');
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('keeps the cards and offers Change amount when the payment cannot be prepared', async () => {
    const refused = Object.assign(new Error('InsufficientFunds'), {
      statusCode: 422,
      code: 'InsufficientFunds',
      userMessage: 'The balance does not cover amount and fee.',
      retryable: false,
    });
    await toReview({ send: jest.fn().mockRejectedValue(refused) });
    await waitFor(() => expect(screen.getByTestId('passkey-send-review-error')).toBeInTheDocument());
    expect(screen.getByTestId('passkey-review-amount')).toHaveTextContent('0.00015 BTC');
    fireEvent.click(screen.getByTestId('passkey-send-change-amount'));
    expect(amount()).toHaveValue('0.00015');
    expect(screen.getByTestId('passkey-send-recipient')).toBeInTheDocument();

    // Send everything names no amount before wallet-api did.
    await press('Send everything');
    await press('Continue to review');
    await waitFor(() => expect(screen.getByTestId('passkey-send-review-error')).toBeInTheDocument());
    expect(screen.queryByTestId('passkey-review-amount')).toBeNull();
    expect(screen.getByTestId('passkey-review-to')).toBeInTheDocument();
  });
});
