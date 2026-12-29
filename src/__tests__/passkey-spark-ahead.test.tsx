// The payment of a scanned invoice with its own amount is prepared beside wallet-api's destination check: the send page
// (PasskeySendPanel) with the real payment view, the real Spark wallet store of @dfx.swiss/react and the real read of
// the scanned text by @dfx.swiss/wallet. wallet-api's answer and the preparation of each send wait until a case lets
// them go on, so every order of the two is a case of its own.
import type { SparkWalletPreparedSend, SparkWalletSendRequest, WalletDestination } from '@dfx.swiss/core';
import { SparkWalletStore, type SparkWalletInterface } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useMemo, useRef, useSyncExternalStore, type JSX } from 'react';

const mockSpark: { current: unknown } = { current: undefined };
// The code jsQR finds in the frames it reads (withCamera without a BarcodeDetector).
const mockJsqr: { read: () => string | undefined } = { read: () => undefined };

jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useWalletApi: () => ({ getPrices: () => Promise.resolve(undefined) }),
}));
jest.mock('../components/home/wallet/passkey-spark', () => ({
  usePasskeySpark: () => mockSpark.current,
  sparkStatusText: () => undefined,
  sparkNetworkFor: () => 'Lightning',
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (_match, key: string) => String(values?.[key])),
  }),
}));
jest.mock('jsqr', () => ({
  __esModule: true,
  default: () => {
    const data = mockJsqr.read();
    return data === undefined ? null : { data };
  },
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn(), isCopying: false }) }));
jest.mock('@dfx.swiss/react-components', () => ({ CopyButton: () => null }));

import { PASSKEY_ERROR_FALLBACK } from '../components/home/wallet/passkey-error-text';
import { JSQR_INTERVAL_MS } from '../components/home/wallet/passkey-qr-decoder';
import { DESTINATION_NOT_SCANNED } from '../components/home/wallet/passkey-scanned-destination';
import { startSparkSendAhead, type SparkAhead } from '../components/home/wallet/passkey-spark-ahead';
import PasskeySparkSend from '../components/home/wallet/passkey-spark-send';
import { CODE_GONE_MS, DESTINATION_UNSUPPORTED, PasskeySendPanel } from '../components/home/wallet/passkey-transfer';

// The example invoices of BOLT #11 over 250,000 sats and without an amount.
const INVOICE =
  'lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh';
const NO_AMOUNT =
  'lnbc1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq9qrsgq357wnc5r2ueh7ck6q93dj32dlqnls087fxdwk8qakdyafkq3yap9us6v52vjjsrvywa6rt52cm9r9zqt8r2t7mlcwspyetp5h2tztugp9lfyql';
// Another one of the same document, over 2,000,000 sats.
const OTHER_INVOICE =
  'lnbc20m1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqhp58yjmdan79s6qqdhdzgynm4zwqd5d7xmw5fk98klysy043l2ahrqs9qrsgq7ea976txfraylvgzuxs8kgcw23ezlrszfnh8r6qtfpr6cxga50aj6txm9rxrydzd06dfeawfk6swupvz4erwnyutnjq7x39ymw6j38gp7ynn44';
const SPARK_ADDRESS = 'spark1pgss9wdyrkavuyyv32hv5zyqqjp8d5zsrj4z2s8c5uzf6x9lg6t6qn8gdpffdh';
const BITCOIN = 'bc1qqk2fea3uc4egh7y4uwlrcvm5szefwncl7qmdeh';
const SCANNED = `lightning:${INVOICE.toUpperCase()}`;
const ANSWER: WalletDestination = {
  kind: 'bolt11',
  family: 'spark',
  normalized: INVOICE,
  amountSats: 250000,
  amountSource: 'invoice',
};

const OFFERED = { Lightning: true, Spark: true };

interface Run {
  request: SparkWalletSendRequest;
  cancelled: boolean;
  decision?: unknown;
  prepare: () => void;
  fail: () => void;
}

let ids = 0;
// What confirms the sends of the session: the passkey, or the wallet password of an e-mail account.
let sessionConfirmation: 'passkey' | 'password' = 'passkey';

function setup() {
  const runs: Run[] = [];
  // Whether the page still offers Lightning (the desk shows its own notice in place of the payment otherwise), and the
  // networks wallet-api offers.
  const offered = { current: true };
  let networks = OFFERED;
  // Whether wallet-api has its destination check on.
  let checkOn = true;
  // Runs right before the page gets the answer, once the store has shown it: both then reach the same render.
  const withAnswer: { run?: () => void } = {};
  const session = {
    sessionState: { status: 'running', attempt: 0 },
    on: () => () => undefined,
    state: () => new Promise(() => undefined),
    payments: () => new Promise(() => undefined),
    sends: () => new Promise(() => undefined),
    send: async (
      request: SparkWalletSendRequest,
      confirm: (prepared: SparkWalletPreparedSend, approval: unknown) => Promise<unknown>,
      options: { onProgress: (progress: unknown) => void },
    ) => {
      ids += 1;
      const id = { clientRequestId: `ahead-request-${ids}`, sendId: `ahead-send-${ids}` };
      const run: Run = { request, cancelled: false, prepare: () => undefined, fail: () => undefined };
      runs.push(run);
      options.onProgress({ stage: 'preparing', ...id });
      await new Promise<void>((resolve, reject) => {
        run.prepare = resolve;
        run.fail = () => reject(Object.assign(new Error('failed'), { code: 'spark-timeout' }));
      });
      const prepared = {
        id: id.sendId,
        clientRequestId: id.clientRequestId,
        destination: { kind: 'bolt11', invoice: INVOICE, amountSats: 250000 },
        amountSat: 250000,
        feeSat: 7,
        totalSat: 250007,
        swapSats: null,
        amountFiat: null,
        rate: null,
        invoiceExpiresAt: null,
        expiresAt: '2099-01-01T00:00:00.000Z',
        renewals: 0,
      } as unknown as SparkWalletPreparedSend;
      run.decision = run.cancelled
        ? false
        : await confirm(prepared, { passkeyRequired: false, approve: () => undefined });
      // Cancelled: closed in the background, nothing of it reaches the store any more.
      if (run.cancelled) return new Promise<never>(() => undefined);
      return {
        send: { id: id.sendId, amountSat: 250000, feeSat: 7 },
        outcome: 'published',
        final: true,
        mayPayAgain: false,
      };
    },
  };
  // wallet-api's answers to the destination check, each let go by the case.
  const checks: { answer: (destination: WalletDestination) => void; refuse: (error: unknown) => void }[] = [];
  const store = new SparkWalletStore({
    session: session as never,
    checkDestination: () =>
      new Promise<WalletDestination>((resolve, reject) => {
        checks.push({ answer: (destination) => resolve({ ...destination }), refuse: reject });
      }),
    refreshMs: 0,
  });
  store.start();
  // `cancelSend` of the store (DFXswiss/packages#430), or while the installed release has none a stand-in with the
  // same effect, as in passkey-spark-send-back.test.tsx. The mark of the run is the session's own.
  const own = (store as unknown as { cancelSend?: () => void }).cancelSend;
  const cancelled = jest.fn();
  const cancelSend = (): void => {
    cancelled();
    if (!['checking', 'preparing', 'confirming'].includes(store.getSnapshot().sending.stage)) return;
    runs[runs.length - 1].cancelled = true;
    if (own) return own();
    store.declineSend();
    (store as unknown as { set: (change: unknown) => void }).set({ sending: { stage: 'idle' } });
  };

  function Page(): JSX.Element {
    const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const wallet = useMemo(
      () => ({
        ...state,
        send: store.send,
        sendDestination: store.sendDestination,
        confirmSend: store.confirmSend,
        declineSend: store.declineSend,
        cancelSend,
        renewSend: store.renewSend,
        retrySend: store.retrySend,
        followSend: store.followSend,
        resetSend: store.resetSend,
        resumeSend: store.resumeSend,
        declineOpenSend: store.declineOpenSend,
      }),
      [state],
    ) as unknown as SparkWalletInterface;
    mockSpark.current = { status: 'open', wallet, confirmation: sessionConfirmation };
    const latest = useRef(wallet);
    latest.current = wallet;
    return (
      <PasskeySendPanel
        loadFees={async () => ({ rates: { fast: 9, normal: 4, slow: 1 } })}
        send={jest.fn()}
        onDone={jest.fn()}
        network="mainnet"
        // As the scope's check (passkey-spark.tsx): the answer is the object the wallet holds then.
        checkDestination={
          checkOn
            ? async (input) => {
                await store.checkDestination(input);
                const { destination } = store.getSnapshot();
                if (destination.status !== 'ready') throw destination;
                if (withAnswer.run) {
                  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
                  withAnswer.run();
                }
                return destination.destination;
              }
            : undefined
        }
        prepareAhead={(scanned) => startSparkSendAhead(latest.current, scanned, networks)}
        aheadNetworks={networks}
        lightning={(destination, back) =>
          offered.current ? (
            <PasskeySparkSend
              destination={destination}
              currency="CHF"
              networks={{ Spark: true, Lightning: true }}
              onBack={back}
              onDone={jest.fn()}
            />
          ) : (
            <p>Lightning is not available</p>
          )
        }
        lightningOpen={(show) => (
          <button type="button" onClick={show}>
            Unfinished payment
          </button>
        )}
      />
    );
  }
  const view = render(<Page />);
  const stage = (): string => store.getSnapshot().sending.stage;
  const offerLightning = (on: boolean): void => {
    offered.current = on;
    view.rerender(<Page />);
  };
  // wallet-api withdraws or offers Lightning alone; the network Spark, and so the Spark wallet, stays.
  const offerNetwork = (on: boolean): void => {
    networks = { ...OFFERED, Lightning: on };
    offerLightning(on);
  };
  const withdrawCheck = (withdrawn = true): void => {
    checkOn = !withdrawn;
    view.rerender(<Page />);
  };
  return { runs, checks, stage, view, cancelled, offerLightning, offerNetwork, withdrawCheck, withAnswer };
}

async function settle(run: () => void = () => undefined): Promise<void> {
  await act(async () => {
    run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function enter(text: string, label = 'Address or invoice'): Promise<void> {
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
  const dialog = screen.getByRole('dialog', { name: 'Enter address' });
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value: text } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
}

async function paste(text: string): Promise<void> {
  await settle();
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => text } });
  try {
    await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Paste' })));
  } finally {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
}

// A camera whose picture shows `code`; each frame is let go by the case, the first one runs as the camera opens. The
// browser's detector reads it, or without one jsQR.
function withCamera(detector = true) {
  const previous: [object, string, PropertyDescriptor | undefined][] = [];
  const define = (target: object, name: string, descriptor: PropertyDescriptor): void => {
    previous.push([target, name, Object.getOwnPropertyDescriptor(target, name)]);
    Object.defineProperty(target, name, { configurable: true, ...descriptor });
  };
  const now = Date.now.bind(Date);
  let passed = 0;
  let nextFrame: FrameRequestCallback | undefined;
  const frame = (): Promise<void> => settle(() => nextFrame?.(0));
  const camera = {
    code: undefined as string | undefined,
    ready: true,
    // Every read of a frame fails.
    broken: false,
    // Time in which the page gets no frame.
    pass: (ms: number): void => {
      passed += ms;
    },
    frame,
    // Time in which the frames go on, the last one at its end.
    watch: async (ms: number): Promise<void> => {
      for (let left = ms; left > 0;) {
        const step = left % JSQR_INTERVAL_MS || JSQR_INTERVAL_MS;
        passed += step;
        left -= step;
        await frame();
      }
    },
    restore: (): void => {
      for (const [target, name, descriptor] of previous.reverse()) {
        if (descriptor) Object.defineProperty(target, name, descriptor);
        else Reflect.deleteProperty(target, name);
      }
    },
  };
  // The clock stands still unless a case lets time pass.
  const start = now();
  define(Date, 'now', { writable: true, value: () => start + passed });
  class Detector {
    detect = () =>
      camera.broken
        ? Promise.reject(new Error('no read'))
        : Promise.resolve(camera.code === undefined ? [] : [{ rawValue: camera.code }]);
  }
  define(globalThis, 'BarcodeDetector', { value: detector ? Detector : undefined });
  mockJsqr.read = () => camera.code;
  define(HTMLVideoElement.prototype, 'videoWidth', { get: () => 10 });
  define(HTMLVideoElement.prototype, 'videoHeight', { get: () => 10 });
  define(HTMLCanvasElement.prototype, 'getContext', {
    value: () => ({ drawImage: () => undefined, getImageData: () => ({ data: new Uint8ClampedArray(400) }) }),
  });
  define(navigator, 'mediaDevices', {
    value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop: () => undefined }] }) },
  });
  define(HTMLMediaElement.prototype, 'readyState', { get: () => (camera.ready ? 4 : 0) });
  define(HTMLMediaElement.prototype, 'play', { value: () => Promise.resolve() });
  define(window, 'requestAnimationFrame', {
    writable: true,
    value: (callback: FrameRequestCallback) => {
      nextFrame = callback;
      return 7;
    },
  });
  define(window, 'cancelAnimationFrame', { writable: true, value: () => undefined });
  return camera;
}

function expectNothingToConfirm(): void {
  expect(screen.queryByTestId('passkey-spark-send-confirm')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();
}

// The two kinds of session take the same path (CONTRIBUTING.md, "Password wallets are equal to PRF wallets").
describe.each(['passkey', 'password'] as const)('a scanned invoice with an amount (%s session)', (confirmation) => {
  beforeEach(() => {
    sessionConfirmation = confirmation;
  });

  it('starts the destination check and the payment without waiting for each other, and offers no confirmation before the answer', async () => {
    const { runs, checks, stage } = setup();
    await enter(SCANNED);

    // Both are out, neither has been answered.
    expect(checks).toHaveLength(1);
    expect(runs.map((run) => run.request)).toEqual([{ destination: INVOICE, scanned: SCANNED }]);

    // The payment is prepared first: it waits, and nothing can be confirmed.
    await settle(() => runs[0].prepare());
    expect(stage()).toBe('confirming');
    expect(screen.getByTestId('passkey-send-checking')).toBeInTheDocument();
    expectNothingToConfirm();

    await settle(() => checks[0].answer(ANSWER));
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent('250007 sats');
    expect(runs[0].decision).toBeUndefined();
    await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' })));
    expect(runs.map((run) => run.decision)).toEqual([true]);
  });

  it('shows receiver and amount with the answer while the payment is still being prepared, and starts no second one', async () => {
    const { runs, checks } = setup();
    await enter(SCANNED);
    await settle(() => checks[0].answer(ANSWER));

    const payment = screen.getByTestId('passkey-spark-send-payment');
    expect(payment).toHaveTextContent(INVOICE);
    expect(payment).toHaveTextContent('250000 sats');
    expectNothingToConfirm();

    await settle(() => runs[0].prepare());
    expect(screen.getByTestId('passkey-spark-send-confirm')).toBeInTheDocument();
    expect(runs).toHaveLength(1);
  });

  const refusals: [string, (check: ReturnType<typeof setup>['checks'][number]) => void, string][] = [
    [
      'is refused',
      (check) =>
        check.refuse(
          Object.assign(new Error('DestinationExpired'), {
            statusCode: 400,
            code: 'DestinationExpired',
            userMessage: 'This invoice has expired. Ask for a new one.',
            retryable: false,
          }),
        ),
      'This invoice has expired. Ask for a new one.',
    ],
    ['fails', (check) => check.refuse(new TypeError('Failed to fetch')), PASSKEY_ERROR_FALLBACK],
    // What the Spark scope ends a waiting check with when it goes away (passkey-spark.test.tsx).
    ['cannot come any more', (check) => check.refuse({ code: 'spark-wallet-closed' }), PASSKEY_ERROR_FALLBACK],
    ['names another invoice', (check) => check.answer({ ...ANSWER, normalized: NO_AMOUNT }), DESTINATION_NOT_SCANNED],
    ['names another amount', (check) => check.answer({ ...ANSWER, amountSats: 250001 }), DESTINATION_NOT_SCANNED],
  ];
  it.each(refusals.flatMap(([name, end, text]) => [false, true].map((ready) => ({ name, end, text, ready }))))(
    'cancels the payment and offers nothing to confirm when the answer $name (already prepared: $ready)',
    async ({ end, text, ready }) => {
      const { runs, checks, stage } = setup();
      await enter(SCANNED);
      if (ready) await settle(() => runs[0].prepare());
      await settle(() => end(checks[0]));

      expect(screen.getByTestId('passkey-send-destination-error')).toHaveTextContent(text);
      expect(runs[0].cancelled).toBe(true);
      expect(stage()).toBe('idle');
      if (!ready) await settle(() => runs[0].prepare());
      expect(runs.map((run) => run.decision)).toEqual([false]);
      expect(stage()).toBe('idle');
      expectNothingToConfirm();
    },
  );

  it.each([
    ['pasted', paste],
    ['entered', enter],
  ])('prepares every %s code beside its check, also one that was refused before', async (_name, give) => {
    const { runs, checks } = setup();
    for (const [index, text] of [SCANNED, SCANNED, SCANNED, OTHER_INVOICE].entries()) {
      await give(text);
      expect(checks).toHaveLength(index + 1);
      expect(runs).toHaveLength(index + 1);
      await settle(() => checks[index].refuse(new TypeError('Failed to fetch')));
    }
    expect(runs.map((run) => run.cancelled)).toEqual([true, true, true, true]);
  });

  describe('with the camera', () => {
    let camera: ReturnType<typeof withCamera>;
    beforeEach(() => {
      camera = withCamera();
    });
    afterEach(() => camera.restore());

    it('prepares a refused code that stays in view only after an answer, and beside its check again once it was away', async () => {
      camera.code = SCANNED;
      const { runs, checks } = setup();
      await settle();
      expect([checks.length, runs.length]).toEqual([1, 1]);

      // The camera starts again and reads the code, which never left it, by itself: only the check goes out.
      await settle(() => checks[0].refuse(new TypeError('Failed to fetch')));
      expect([checks.length, runs.length]).toEqual([2, 1]);
      // A frame that misses the code is no new scan, and neither is a time without a picture.
      camera.code = undefined;
      await settle(() => checks[1].refuse(new TypeError('Failed to fetch')));
      await camera.watch(CODE_GONE_MS - 1);
      camera.ready = false;
      await camera.watch(CODE_GONE_MS);
      // The first picture after it may miss the code as well: only a second of pictures without it counts.
      camera.ready = true;
      await camera.frame();
      // Neither do frames the reader fails on, though the camera shows its picture.
      camera.broken = true;
      await camera.watch(CODE_GONE_MS);
      camera.broken = false;
      await camera.frame();
      // Nor does the time in which the page gets no frame at all, as a tab in the background.
      camera.pass(CODE_GONE_MS);
      await camera.frame();
      camera.code = SCANNED;
      await camera.frame();
      expect([checks.length, runs.length]).toEqual([3, 1]);

      // Taken away and shown again: both requests go out together.
      camera.code = undefined;
      await settle(() => checks[2].refuse(new TypeError('Failed to fetch')));
      await camera.watch(CODE_GONE_MS);
      camera.code = SCANNED;
      await camera.frame();
      expect([checks.length, runs.length]).toEqual([4, 2]);
    });

    it('takes a code it refused while the check was off again once the check is back', async () => {
      camera.code = SCANNED;
      const { runs, checks, withdrawCheck } = setup();
      await settle();
      expect([checks.length, runs.length]).toEqual([1, 1]);
      await settle(() => withdrawCheck());
      await settle();
      expect(screen.getByTestId('passkey-send-recipient-invalid')).toBeInTheDocument();
      expect([checks.length, runs.length]).toEqual([1, 1]);

      // Taken away, and shown again after wallet-api switched its check on.
      camera.code = undefined;
      await camera.watch(CODE_GONE_MS);
      await settle(() => withdrawCheck(false));
      expect(screen.queryByTestId('passkey-send-recipient-invalid')).not.toBeInTheDocument();
      camera.code = SCANNED;
      await camera.frame();
      expect([checks.length, runs.length]).toEqual([2, 2]);
    });

    it('prepares another code of the same invoice beside its check, and a refused one entered by hand', async () => {
      camera.code = SCANNED;
      const { runs, checks } = setup();
      await settle();
      camera.code = `bitcoin:?amount=0.0025&lightning=${INVOICE}`;
      await settle(() => checks[0].refuse(new TypeError('Failed to fetch')));
      expect([checks.length, runs.length]).toEqual([2, 2]);

      camera.code = undefined;
      await settle(() => checks[1].refuse(new TypeError('Failed to fetch')));
      await enter(`bitcoin:?amount=0.0025&lightning=${INVOICE}`);
      expect([checks.length, runs.length]).toEqual([3, 3]);
    });

    it('starts it from its view after a matching answer, and beside the check again once that view was left', async () => {
      camera.code = SCANNED;
      const { runs, checks } = setup();
      await settle();
      await settle(() => checks[0].refuse(new TypeError('Failed to fetch')));
      expect([checks.length, runs.length]).toEqual([2, 1]);
      await settle(() => checks[1].answer(ANSWER));
      expect(runs).toHaveLength(2);
      await settle(() => runs[1].prepare());

      await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Back' })));
      await settle();
      expect([checks.length, runs.length]).toEqual([3, 3]);
    });
  });

  it('does not take a frame jsQR leaves out for one without the refused code', async () => {
    const camera = withCamera(false);
    try {
      camera.code = SCANNED;
      const { runs, checks } = setup();
      await settle();
      await settle(() => checks[0].refuse(new TypeError('Failed to fetch')));
      expect([checks.length, runs.length]).toEqual([2, 1]);

      // The last read before the second is over misses the code; the frame at the second is left out.
      camera.code = undefined;
      await settle(() => checks[1].refuse(new TypeError('Failed to fetch')));
      await camera.watch(CODE_GONE_MS - JSQR_INTERVAL_MS / 2);
      camera.pass(JSQR_INTERVAL_MS / 2);
      await camera.frame();
      camera.code = SCANNED;
      camera.pass(JSQR_INTERVAL_MS / 2);
      await camera.frame();
      expect([checks.length, runs.length]).toEqual([3, 1]);
    } finally {
      camera.restore();
    }
  });

  it('is cancelled when Lightning is no longer offered as the answer arrives, and waits for Continue once it is again', async () => {
    const { runs, checks, stage, offerLightning } = setup();
    await enter(SCANNED);
    await settle(() => offerLightning(false));
    await settle(() => checks[0].answer(ANSWER));

    expect(screen.getByText('Lightning is not available')).toBeInTheDocument();
    expect(runs[0].cancelled).toBe(true);
    expect(stage()).toBe('idle');
    await settle(() => runs[0].prepare());
    expect(runs.map((run) => run.decision)).toEqual([false]);

    await settle(() => offerLightning(true));
    expect(runs).toHaveLength(1);
    await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Continue' })));
    expect(runs).toHaveLength(2);
    await settle(() => runs[1].prepare());
    expect(screen.getByTestId('passkey-spark-send-confirm')).toBeInTheDocument();
  });

  it('is cancelled once when wallet-api withdraws only Lightning while the check is open, and waits for Continue once it is back', async () => {
    const { runs, checks, stage, cancelled, offerNetwork } = setup();
    await enter(SCANNED);
    await settle(() => offerNetwork(false));
    expect(checks).toHaveLength(1);
    expect(runs[0].cancelled).toBe(true);
    expect(stage()).toBe('idle');

    await settle(() => checks[0].answer(ANSWER));
    expect(screen.getByText('Lightning is not available')).toBeInTheDocument();
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(runs).toHaveLength(1);

    await settle(() => offerNetwork(true));
    expect(runs).toHaveLength(1);
    await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Continue' })));
    expect(runs).toHaveLength(2);
    await settle(() => runs[1].prepare());
    expect(screen.getByTestId('passkey-spark-send-confirm')).toBeInTheDocument();
  });

  it.each([
    ['beside the check', SCANNED, 1],
    ['only after it', `bitcoin:${BITCOIN}?amount=0.0025&lightning=${INVOICE}`, 0],
  ])(
    'starts and shows nothing after a check that was switched off meanwhile (prepared %s)',
    async (_name, code, sent) => {
      const { runs, checks, stage, cancelled, withdrawCheck } = setup();
      await enter(code);
      expect([checks.length, runs.length]).toEqual([1, sent]);
      await settle(() => withdrawCheck());
      expect(cancelled).toHaveBeenCalledTimes(sent);
      expect(screen.queryByTestId('passkey-send-checking')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Enter' })).toBeInTheDocument();

      await settle(() => checks[0].answer(ANSWER));
      expect(runs).toHaveLength(sent);
      expect(stage()).toBe('idle');
      expect(screen.queryByTestId(/^passkey-spark-send-/)).not.toBeInTheDocument();
    },
  );

  it.each([
    ['beside the check', SCANNED, 1],
    ['only after it', `bitcoin:${BITCOIN}?amount=0.0025&lightning=${INVOICE}`, 0],
  ])(
    'starts and shows nothing when the check is switched off in the same render as its answer (prepared %s)',
    async (_name, code, sent) => {
      const { runs, checks, stage, cancelled, withdrawCheck, withAnswer } = setup();
      withAnswer.run = () => withdrawCheck();
      await enter(code);
      await settle(() => checks[0].answer(ANSWER));
      expect(runs).toHaveLength(sent);
      expect(cancelled).toHaveBeenCalledTimes(sent);
      expect(stage()).toBe('idle');
      expect(screen.queryByTestId(/^passkey-spark-send-/)).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-send-checking')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Enter' })).toBeInTheDocument();
    },
  );

  it('belongs to one view only: withdrawn and offered again under the open view, it is cancelled once and waits for Continue', async () => {
    const { runs, checks, cancelled, offerNetwork } = setup();
    await enter(SCANNED);
    await settle(() => checks[0].answer(ANSWER));
    await settle(() => offerNetwork(false));
    expect(runs[0].cancelled).toBe(true);
    await settle(() => offerNetwork(true));

    // One start by itself per scan: the view that comes back offers Continue, and leaving it cancels nothing.
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    expect(runs).toHaveLength(1);
    await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Back' })));
    expect(cancelled).toHaveBeenCalledTimes(1);
  });

  it('is prepared beside the check as well when a BIP-21 code without an address carries it, with the note on its amount', async () => {
    const { runs, checks } = setup();
    const code = `bitcoin:?amount=0.001&lightning=${INVOICE}`;
    await enter(code);
    expect(checks).toHaveLength(1);
    expect(runs.map((run) => run.request)).toEqual([{ destination: INVOICE, scanned: code }]);
    await settle(() => runs[0].prepare());
    expectNothingToConfirm();

    await settle(() => checks[0].answer({ ...ANSWER, uriAmountSats: 100000 }));
    expect(screen.getByTestId('passkey-spark-send-amount-other')).toHaveTextContent('100000 sats');
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent('250007 sats');
    expect(runs).toHaveLength(1);
  });

  it('is prepared beside the check with the amount of such a code when the invoice names none', async () => {
    const { runs, checks } = setup();
    const code = `bitcoin:?amount=0.0025&lightning=${NO_AMOUNT}`;
    await enter(code);
    expect(checks).toHaveLength(1);
    expect(runs.map((run) => run.request)).toEqual([
      { destination: NO_AMOUNT, amountSats: 250000, amountFromCode: true, scanned: code },
    ]);
    await settle(() => runs[0].prepare());
    expectNothingToConfirm();

    await settle(() => checks[0].answer({ ...ANSWER, normalized: NO_AMOUNT, amountSource: 'uri' }));
    expect(screen.getByTestId('passkey-spark-send-amount-from-code')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent('250007 sats');
    expect(runs).toHaveLength(1);
  });

  it('clears a payment that failed before its text was refused', async () => {
    const { runs, checks, stage } = setup();
    await enter(SCANNED);
    await settle(() => runs[0].fail());
    expect(stage()).toBe('failed');
    await settle(() => checks[0].answer({ ...ANSWER, amountSats: 1 }));
    expect(stage()).toBe('idle');
  });

  it('shows a payment that failed before the answer with the way to try it again', async () => {
    const { runs, checks } = setup();
    await enter(SCANNED);
    await settle(() => runs[0].fail());
    await settle(() => checks[0].answer(ANSWER));
    expect(screen.getByTestId('passkey-spark-send-failed')).toHaveAttribute('data-code', 'spark-timeout');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(runs).toHaveLength(1);
  });

  it.each([
    ['the page is left', 'page'],
    ['the unfinished payments are opened', 'hint'],
  ])('is cancelled while both requests are open when %s', async (_name, way) => {
    const { runs, checks, stage, view } = setup();
    await enter(SCANNED);
    await settle(() =>
      way === 'page' ? view.unmount() : fireEvent.click(screen.getByRole('button', { name: 'Unfinished payment' })),
    );
    expect(runs[0].cancelled).toBe(true);
    expect(stage()).toBe('idle');

    // The late answers change nothing.
    await settle(() => checks[0].answer(ANSWER));
    await settle(() => runs[0].prepare());
    expect(runs.map((run) => run.decision)).toEqual([false]);
    expect(stage()).toBe('idle');
    expectNothingToConfirm();
  });

  it('is cancelled when its view is left while it is still being prepared', async () => {
    const { runs, checks, stage, view } = setup();
    await enter(SCANNED);
    await settle(() => checks[0].answer(ANSWER));
    expect(runs[0].cancelled).toBe(false);
    await settle(() => view.unmount());
    expect(runs[0].cancelled).toBe(true);
    expect(stage()).toBe('idle');
  });

  // The page alone, without a way to pay over Lightning: every check ends refused.
  async function refusedByPage(prepareAhead: () => SparkAhead | undefined): Promise<() => Promise<void>> {
    render(
      <PasskeySendPanel
        loadFees={async () => ({ rates: { fast: 9, normal: 4, slow: 1 } })}
        send={jest.fn()}
        onDone={jest.fn()}
        network="mainnet"
        checkDestination={async () => ANSWER}
        prepareAhead={prepareAhead}
      />,
    );
    return async () => {
      await enter(SCANNED, 'Bitcoin address');
      await settle();
      expect(screen.getByTestId('passkey-send-destination-error')).toHaveTextContent(DESTINATION_UNSUPPORTED);
    };
  }

  it('is cancelled as well while the page knows no way to pay it', async () => {
    const cancel = jest.fn();
    const scan = await refusedByPage(() => ({ network: 'Lightning', cancel }));
    await scan();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('startSparkSendAhead', () => {
  const walletOf = (patch: Record<string, unknown> = {}) => ({
    send: jest.fn(() => Promise.resolve()),
    cancelSend: jest.fn(),
    resetSend: jest.fn(),
    session: { status: 'running' },
    sending: { stage: 'idle' },
    ...patch,
  });
  const start = (
    wallet: ReturnType<typeof walletOf>,
    text: string,
    networks: Parameters<typeof startSparkSendAhead>[2] = OFFERED,
  ) => startSparkSendAhead(wallet as unknown as SparkWalletInterface, text, networks);

  it.each([
    ['a BIP-21 code that names no amount at all', `bitcoin:?lightning=${NO_AMOUNT}`],
    ['a BIP-21 code with an address', `bitcoin:${BITCOIN}?amount=0.0025&lightning=${INVOICE}`],
    ['a Spark address', SPARK_ADDRESS],
    ['a Lightning address', 'alice@pay.example.com'],
    ['an LNURL-pay link', 'http://localhost:3000/v1/lnurlp/pl_1'],
    ['an invoice without an amount', NO_AMOUNT],
    ['a Bitcoin address', BITCOIN],
    ['a text the device cannot read', 'hello'],
  ])('starts nothing for %s: it keeps the path after the check', (_name, text) => {
    const wallet = walletOf();
    expect(start(wallet, text)).toBeUndefined();
    expect(wallet.send).not.toHaveBeenCalled();
  });

  it.each([
    ['the package cannot cancel', { cancelSend: undefined }],
    ['the wallet does not run', { session: { status: 'paused' } }],
    ['the wallet is still on another payment', { sending: { stage: 'following' } }],
  ])('starts nothing while %s', (_name, patch) => {
    const wallet = walletOf(patch);
    expect(start(wallet, INVOICE)).toBeUndefined();
    expect(wallet.send).not.toHaveBeenCalled();
  });

  it('sends a Spark address with the amount of its code, and each payment only on a network wallet-api offers', () => {
    const wallet = walletOf();
    const scanned = `bitcoin:?amount=0.0025&lightning=${SPARK_ADDRESS}`;
    expect(start(wallet, scanned, { Lightning: true, Spark: false })).toBeUndefined();
    expect(start(wallet, INVOICE, { Lightning: false, Spark: true })).toBeUndefined();
    // Before wallet-api's config named its networks.
    expect(startSparkSendAhead(wallet as unknown as SparkWalletInterface, INVOICE, undefined)).toBeUndefined();
    expect(wallet.send).not.toHaveBeenCalled();
    expect(start(wallet, scanned)).toBeDefined();
    const request = { destination: SPARK_ADDRESS, amountSats: 250000, amountFromCode: true, scanned };
    expect(wallet.send).toHaveBeenCalledWith(request);
  });

  it('sends the invoice as the device read it, with the scanned text, and answers what cancels it', () => {
    const wallet = walletOf();
    const ahead = start(wallet, SCANNED);
    expect(ahead?.network).toBe('Lightning');
    expect(wallet.send).toHaveBeenCalledWith({ destination: INVOICE, scanned: SCANNED });
    expect(wallet.cancelSend).not.toHaveBeenCalled();
    ahead?.cancel();
    expect(wallet.cancelSend).toHaveBeenCalledTimes(1);
    expect(wallet.resetSend).toHaveBeenCalledTimes(1);
    // Its second holder ends nothing that was started since.
    ahead?.cancel();
    expect(wallet.cancelSend).toHaveBeenCalledTimes(1);
    expect(wallet.resetSend).toHaveBeenCalledTimes(1);
  });
});
