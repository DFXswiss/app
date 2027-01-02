// The rate the chosen fee option shows, in every step of a payment while wallet-api's estimates move underneath: without
// a payment the newest estimate, since wallet-api takes its own when the request arrives; with one the rate it pays.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn(), isCopying: false }) }));
// The payment the page follows after its submit (passkey-payment-status.ts, with its own test).
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => undefined }));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import {
  PasskeySendPanel,
  type SendFees,
  type SendPayment,
  type SendResult,
} from '../components/home/wallet/passkey-transfer';
import { SendPageStepContext } from '../components/home/wallet/passkey-wallet-page';
import { FeatureFlags } from '../config/feature-flags';

const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const VSIZE = 141;

interface Gate<T> {
  wait: Promise<T>;
  open: (value: T) => Promise<void>;
  fail: (code: string) => Promise<void>;
}

function gate<T>(): Gate<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const wait = new Promise<T>((done, failed) => {
    resolve = done;
    reject = failed;
  });
  wait.catch(() => undefined);
  return {
    wait,
    open: (value) => act(async () => resolve(value)),
    fail: (code) => act(async () => reject(Object.assign(new Error(code), { code }))),
  };
}

const switches = { ultra: FeatureFlags.walletUltraFee, btc: FeatureFlags.walletBtcAmount };
afterEach(() => {
  FeatureFlags.walletUltraFee = switches.ultra;
  FeatureFlags.walletBtcAmount = switches.btc;
});

describe.each([
  { ultra: false, preselected: 'Normal', other: 'Fast' },
  { ultra: true, preselected: 'Fast', other: 'Normal' },
])('the rate of the chosen fee option, switch walletUltraFee $ultra', ({ ultra, preselected, other }) => {
  // wallet-api's estimate of both options now, and what its payment pays above it.
  let estimate: number;
  let extra: number;
  let connects: Gate<void>;
  let prepares: Gate<void>;
  let submits: Gate<SendResult>;
  let resubmits: Gate<SendResult>;
  let move: (to: number) => Promise<void>;

  const press = (name: string | RegExp) => act(async () => fireEvent.click(screen.getByRole('button', { name })));
  const option = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });
  const note = () => screen.queryByTestId('passkey-send-fee-changed');
  const pays = (rate: number) => expect(screen.getByText(`${VSIZE * rate} sats`)).toBeInTheDocument();
  const hold = () => {
    connects = gate();
    prepares = gate();
  };

  // A send as a hardware account runs it: the device connects, then wallet-api takes its estimate of that moment.
  const send: SendPayment = async (_input, confirm) => {
    const [connected, prepared] = [connects.wait, prepares.wait];
    await connected;
    const feeRate = estimate + extra;
    await prepared;
    const review = { destination: ADDR, amount: 15000, fee: VSIZE * feeRate, feeRate, change: 84859 };
    if (!(await confirm(review))) throw new Error('declined');
    return submits.wait;
  };

  beforeEach(async () => {
    FeatureFlags.walletUltraFee = ultra;
    FeatureFlags.walletBtcAmount = false;
    estimate = 4;
    extra = 0;
    hold();
    submits = gate();
    resubmits = gate();
    const fees = async (): Promise<SendFees> => ({ rates: { fast: estimate, normal: estimate, slow: 1 } });
    const tree = (live: number) => (
      <PasskeySendPanel
        live={live}
        estimatesInReview
        loadFees={fees}
        send={send}
        resubmit={() => resubmits.wait}
        onDone={jest.fn()}
        network="regtest"
      />
    );
    const { rerender } = render(tree(0));
    await act(async () => undefined);
    let live = 0;
    move = async (to) => {
      estimate = to;
      live += 1;
      await act(async () => rerender(tree(live)));
    };
    await press('Enter');
    const dialog = screen.getByRole('dialog', { name: 'Enter address' });
    fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: ADDR } });
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' })));
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
  });

  async function firstReview(): Promise<void> {
    await press('Continue');
    await connects.open();
    await prepares.open();
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
  }

  // The other option is chosen, its estimate moves from 4 to 7 while the device connects, and wallet-api takes 7.
  async function prepared(): Promise<void> {
    await firstReview();
    hold();
    await press(new RegExp(`^${other}`));
    await move(7);
    await connects.open();
    await prepares.open();
  }

  async function failed(): Promise<void> {
    await prepared();
    await press('Confirm and send');
    await submits.fail('submit-unknown');
  }

  it('idle: an estimate that moved on the form is the one of the review', async () => {
    await move(7);
    await firstReview();
    expect(option(preselected)).toHaveTextContent('7 sat/vB');
    expect(option(preselected)).toHaveAttribute('aria-pressed', 'true');
    pays(7);
    expect(note()).not.toBeInTheDocument();
  });

  it('the first payment: an estimate that moved while its device connected is the one of the review', async () => {
    await press('Continue');
    await move(7);
    await connects.open();
    await prepares.open();
    expect(option(preselected)).toHaveTextContent('7 sat/vB');
    pays(7);
    expect(note()).not.toBeInTheDocument();
  });

  it('option chosen and device connecting: every newer estimate shows, the last one is paid', async () => {
    await firstReview();
    hold();
    await press(new RegExp(`^${other}`));
    expect(option(other)).toHaveTextContent('4 sat/vB');
    await move(7);
    expect(option(other)).toHaveTextContent('7 sat/vB');
    await move(8);
    expect(option(other)).toHaveTextContent('8 sat/vB');
    expect(option(other)).toHaveAttribute('aria-pressed', 'true');
    expect(note()).not.toBeInTheDocument();
    await connects.open();
    await prepares.open();
    expect(option(other)).toHaveTextContent('8 sat/vB');
    pays(8);
    expect(note()).not.toBeInTheDocument();
  });

  it('preparing: the payment pays the estimate before the last one, and the review says the newer one', async () => {
    await firstReview();
    hold();
    await press(new RegExp(`^${other}`));
    await move(7);
    await connects.open();
    await move(8);
    expect(option(other)).toHaveTextContent('8 sat/vB');
    await prepares.open();
    expect(option(other)).toHaveTextContent('7 sat/vB');
    pays(7);
    expect(note()).toHaveTextContent(`The estimate for ${other} is now 8 sat/vB. Choose ${other} again to use it.`);
  });

  it('review: the rate of the payment stays, and choosing the option again prepares at the newer estimate', async () => {
    await prepared();
    expect(note()).not.toBeInTheDocument();
    await move(9);
    expect(option(other)).toHaveTextContent('7 sat/vB');
    expect(option(preselected)).toHaveTextContent('9 sat/vB');
    expect(note()).toHaveTextContent('9 sat/vB');
    hold();
    await press(new RegExp(`^${other}`));
    expect(option(other)).toHaveTextContent('9 sat/vB');
    await connects.open();
    await prepares.open();
    expect(option(other)).toHaveTextContent('9 sat/vB');
    pays(9);
    expect(note()).not.toBeInTheDocument();
  });

  it('confirmed, while the gate or the device waits and the submit runs: the rate of the payment stays', async () => {
    await prepared();
    await press('Confirm and send');
    await move(9);
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeInTheDocument();
    expect(option(other)).toHaveTextContent('7 sat/vB');
    expect(option(other)).toHaveAttribute('aria-pressed', 'true');
    pays(7);
    expect(note()).not.toBeInTheDocument();
  });

  it('outcome and Try again: the rate of the payment stays', async () => {
    await failed();
    await move(9);
    expect(option(other)).toHaveTextContent('7 sat/vB');
    expect(note()).not.toBeInTheDocument();
    await press('Try again');
    await move(10);
    expect(option(other)).toHaveTextContent('7 sat/vB');
    pays(7);
    await resubmits.fail('submit-unknown');
    await move(11);
    expect(option(other)).toHaveTextContent('7 sat/vB');
    pays(7);
  });

  it('a refused prepare and its Try again: the newest estimate shows, then the rate of the payment', async () => {
    await firstReview();
    hold();
    await press(new RegExp(`^${other}`));
    await move(7);
    await connects.open();
    await prepares.fail('InsufficientFunds');
    expect(option(other)).toHaveTextContent('7 sat/vB');
    await move(8);
    expect(option(other)).toHaveTextContent('8 sat/vB');
    hold();
    await press('Try again');
    await move(9);
    await connects.open();
    await prepares.open();
    expect(option(other)).toHaveTextContent('9 sat/vB');
    pays(9);
    expect(note()).not.toBeInTheDocument();
  });

  // A payment that spends coins with unconfirmed parents pays for them too: no estimate moved.
  it('a payment that pays more than its estimate: its own rate, and no note before the estimate moves', async () => {
    extra = 3;
    await firstReview();
    expect(option(preselected)).toHaveTextContent('7 sat/vB');
    pays(7);
    expect(note()).not.toBeInTheDocument();
    await move(5);
    expect(option(preselected)).toHaveTextContent('7 sat/vB');
    expect(note()).toHaveTextContent('5 sat/vB');
  });
});

// Every live update reads the fees. Only a running prepare needs more than the newest answer; a panel that stays open on
// the form, an outcome or a refusal must not keep the answers of hours.
describe('the fee answers of a long stream of live updates', () => {
  const UPDATES = 60;
  // React keeps the state of its last renders; everything beyond these few is kept by the panel.
  const KEPT = 8;
  setFlagsFromString('--expose_gc');
  const collectGarbage = runInNewContext('gc') as () => void;

  let answers: WeakRef<SendFees>[];
  let prepares: Gate<number>;
  let back: (() => void) | undefined;
  let update: () => Promise<void>;
  const press = (name: string | RegExp) => act(async () => fireEvent.click(screen.getByRole('button', { name })));
  const goBack = () => act(async () => back?.());

  const send: SendPayment = async (_input, confirm) => {
    const feeRate = await prepares.wait;
    const review = { destination: ADDR, amount: 15000, fee: VSIZE * feeRate, feeRate, change: 84859 };
    if (!(await confirm(review))) throw new Error('declined');
    return { txid: 'a'.repeat(64) };
  };

  beforeEach(async () => {
    FeatureFlags.walletUltraFee = false;
    FeatureFlags.walletBtcAmount = false;
    answers = [];
    prepares = gate();
    const fees = async (): Promise<SendFees> => {
      const answer = { rates: { fast: 9, normal: 4, slow: 1 } };
      answers.push(new WeakRef(answer));
      return answer;
    };
    const step = { report: jest.fn(), setBack: (handler?: () => void) => (back = handler), setBusy: jest.fn() };
    const tree = (live: number) => (
      <SendPageStepContext.Provider value={step as never}>
        <PasskeySendPanel
          live={live}
          estimatesInReview
          loadFees={fees}
          send={send}
          onDone={jest.fn()}
          network="regtest"
        />
      </SendPageStepContext.Provider>
    );
    const { rerender } = render(tree(0));
    await act(async () => undefined);
    let live = 0;
    update = () => act(async () => rerender(tree(++live)));
    await press('Enter');
    const dialog = screen.getByRole('dialog', { name: 'Enter address' });
    fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: ADDR } });
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' })));
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
  });

  async function reviewed(): Promise<void> {
    await press('Continue');
    await prepares.open(4);
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
  }

  it.each<[string, () => Promise<void>]>([
    ['the form, before any payment', async () => undefined],
    ['the review', reviewed],
    [
      'the outcome',
      async () => {
        await reviewed();
        await press('Confirm and send');
        expect(screen.getByText('Payment sent')).toBeInTheDocument();
      },
    ],
    [
      'a refused prepare',
      async () => {
        await press('Continue');
        await prepares.fail('InsufficientFunds');
      },
    ],
    [
      'the scanner, after Back from a prepare that still runs',
      async () => {
        await press('Continue');
        await goBack();
        expect(screen.getByRole('button', { name: 'Enter' })).toBeInTheDocument();
      },
    ],
    [
      'the form, after Back from a change of the fee that still runs',
      async () => {
        await reviewed();
        prepares = gate();
        await press(/^Fast/);
        await goBack();
        expect(screen.getByLabelText('Amount (sats)')).toBeInTheDocument();
      },
    ],
  ])('are not kept on %s', async (_screen, reach) => {
    await reach();
    answers = [];
    for (let count = 0; count < UPDATES; count += 1) await update();
    expect(answers).toHaveLength(UPDATES);
    // A WeakRef holds its answer until the task that made it has ended.
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    collectGarbage();
    expect(answers.filter((answer) => answer.deref() !== undefined).length).toBeLessThanOrEqual(KEPT);
  });
});
