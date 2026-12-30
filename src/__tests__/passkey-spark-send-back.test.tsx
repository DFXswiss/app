// Leaving the confirm step of a Lightning payment and scanning another code, with the real Spark wallet store of
// @dfx.swiss/react (SparkWalletStore) and a session that prepares every send and waits for the user's decision, as the
// package's session does; a cancel is the store's own `cancelSend`. The page header's Back is the one of the send page (passkey-send-back.ts): the Lightning
// view takes it over, so a payment that waits for its confirmation is declined before the camera opens again, and a
// view of another scanned code never shows the confirmation of the earlier one.
import type { SparkWalletPreparedSend, SparkWalletSendRequest, WalletApi, WalletDestination } from '@dfx.swiss/core';
import { SparkWalletStore } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode, useCallback, useMemo, useRef, useState, useSyncExternalStore, type JSX } from 'react';

const mockSpark: { current: unknown } = { current: undefined };

jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useWalletApi: () => ({ getPrices: () => Promise.resolve(undefined) }),
}));
jest.mock('../components/home/wallet/passkey-spark', () => ({
  usePasskeySpark: () => mockSpark.current,
  sparkStatusText: () => undefined,
  sparkNetworkFor: (send: { kind: string }) => (send.kind === 'sparkAddress' ? 'Spark' : 'Lightning'),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (_match, key: string) => String(values?.[key])),
  }),
}));
// The binding to the scanned text has its own tests (passkey-scanned-destination.test.ts); here the device reads the
// invoice the answer names.
jest.mock('../components/home/wallet/passkey-scanned-destination', () => ({
  DESTINATION_NOT_SCANNED: 'not scanned',
  bindScannedDestination: (_input: string, destination: { normalized: string }) => ({
    paid: { kind: 'bolt11', invoice: destination.normalized },
  }),
  scannedInvoiceExpiresAt: () => Date.parse('2098-12-31T23:00:00.000Z'),
  scannedReceiver: (paid: { invoice: string }) => paid.invoice,
}));

import PasskeySparkSend, {
  namesAnotherCode,
  SPARK_SEND_EARLIER,
  SPARK_SEND_EARLIER_ON_WAY,
  SPARK_SEND_EARLIER_RESTART,
  SPARK_SEND_EARLIER_SENT,
} from '../components/home/wallet/passkey-spark-send';
import { LightningBackContext } from '../components/home/wallet/passkey-send-back';
import { notingTakenUpSends } from '../components/home/wallet/passkey-spark-taken-up';

const INVOICE_A = `lnbc10u1p${'a'.repeat(120)}`;
const INVOICE_B = `lnbc20u1p${'b'.repeat(120)}`;
const answerOf = (invoice: string, sats: number): WalletDestination => ({
  kind: 'bolt11',
  family: 'spark',
  normalized: invoice,
  amountSats: sats,
  amountSource: 'invoice',
  expiresAt: '2098-12-31T23:00:00.000Z',
});

function preparedOf(request: SparkWalletSendRequest, id: string): SparkWalletPreparedSend {
  const sats = request.destination === INVOICE_A ? 1000 : 2000;
  return {
    id,
    // A repeated payment intent keeps its request id, as the package's retrySend does.
    clientRequestId: request.clientRequestId ?? `request-${id}`,
    destination: { kind: 'bolt11', invoice: request.destination as string, amountSats: sats },
    amountSat: sats,
    feeSat: 1,
    totalSat: sats + 1,
    swapSats: null,
    amountFiat: null,
    rate: null,
    invoiceExpiresAt: null,
    expiresAt: '2099-01-01T00:00:00.000Z',
    renewals: 0,
  } as unknown as SparkWalletPreparedSend;
}

// A session as the package's: it prepares the send, asks the confirm step and ends the send by the user's decision.
// With `onItsWay`, a confirmed send reports `signing` and ends only when the case settles it (`end`).
// An ending that is not paid throws `code` (default spark-signer-timeout).
type Ending = { paid: boolean; code?: string };
let sendIds = 0;

// With `promptCancelled`, the passkey prompt of the first confirmed send gives nothing (`passkey-declined`), as the
// package ends it; Try again repeats the same payment intent with its request id.
// With `held`, a send stays at `preparing` until the case lets it go on (`goOn`, by its number).
// With `stored`, the invoice has an older unsigned send: while it is open, wallet-api answers a new one 409
// `SparkInvoiceSendOpen`, through the api the app gives the session, and the session goes on with the older send, which
// every end but a failure closes.
function fakeSession(onItsWay = false, promptCancelled = false, held = false, stored = false) {
  const older = { open: stored, sendId: 'send-older' };
  const api = notingTakenUpSends({
    sparkCreateSend: () =>
      older.open
        ? Promise.reject(Object.assign(new Error('open'), { code: 'SparkInvoiceSendOpen', sendId: older.sendId }))
        : Promise.resolve({ id: 'send-new' }),
  } as unknown as WalletApi);
  const decisions: { request: SparkWalletSendRequest; decision: unknown }[] = [];
  const goOn: (() => void)[] = [];
  let next = 0;
  let settleSend: ((ending: Ending) => void) | undefined;
  // How the call of a cancelled send ends: as the package ends it (`spark-send-cancelled`), or as the case sets it.
  const cancelledEnd: { run: () => Promise<unknown> } = {
    run: () => Promise.reject(Object.assign(new Error('cancelled'), { code: 'spark-send-cancelled' })),
  };
  const session = {
    sessionState: { status: 'running', attempt: 0 },
    on: () => () => undefined,
    state: () => new Promise(() => undefined),
    payments: () => new Promise(() => undefined),
    sends: () => new Promise(() => undefined),
    send: async (
      request: SparkWalletSendRequest,
      confirm: (prepared: SparkWalletPreparedSend, approval: unknown) => Promise<unknown>,
      options: { onProgress: (progress: unknown) => void; cancelled: () => boolean },
    ) => {
      next += 1;
      // Request ids are unique in the file, as the package's are: the marks of confirmed sends outlive a case.
      sendIds += 1;
      const prepared = preparedOf(request, `send-${sendIds}`);
      // As the package's session: the request id is reported before the confirm step, so a failed send keeps it.
      options.onProgress({ stage: 'preparing', clientRequestId: prepared.clientRequestId, sendId: prepared.id });
      const takenUp = await api.sparkCreateSend({ clientRequestId: prepared.clientRequestId } as never).then(
        () => false,
        () => true,
      );
      if (held) await new Promise<void>((resolve) => goOn.push(resolve));
      // As the package's session: a cancelled send is never offered, and only its call goes on, until it is closed.
      const decision = options.cancelled()
        ? false
        : await confirm(prepared, { passkeyRequired: false, approve: () => undefined });
      decisions.push({ request, decision });
      if (takenUp && decision !== true) older.open = false;
      if (decision !== true && options.cancelled()) return cancelledEnd.run();
      if (decision !== true) throw Object.assign(new Error('declined'), { code: 'user-declined' });
      if (promptCancelled && next === 1) {
        throw Object.assign(new Error('The passkey did not confirm'), { code: 'passkey-declined' });
      }
      if (onItsWay) {
        options.onProgress({ stage: 'signing', clientRequestId: prepared.clientRequestId, sendId: prepared.id });
        const ending = await new Promise<Ending>((resolve) => {
          settleSend = resolve;
        });
        if (!ending.paid) throw Object.assign(new Error('failed'), { code: ending.code ?? 'spark-signer-timeout' });
      }
      return {
        send: { id: prepared.id, amountSat: prepared.amountSat, feeSat: prepared.feeSat },
        outcome: 'published',
        final: true,
        mayPayAgain: false,
      };
    },
  };
  const end = (ending: Ending): void => settleSend?.(ending);
  return { session, decisions, end, sends: () => next, goOn, cancelledEnd, older };
}

// While `on`, the page keeps the first failed state it gets: what the store starts from it is not published yet.
const hold: { on: boolean; state?: ReturnType<SparkWalletStore['getSnapshot']> } = { on: false };
afterEach(() => {
  hold.on = false;
  hold.state = undefined;
});
function publishedState(store: SparkWalletStore): ReturnType<SparkWalletStore['getSnapshot']> {
  const state = store.getSnapshot();
  if (hold.on && !hold.state && state.sending.stage === 'failed') hold.state = state;
  return hold.state ?? state;
}

function useStoreWallet(store: SparkWalletStore, cancelSend?: () => void) {
  const state = useSyncExternalStore(store.subscribe, () => publishedState(store));
  return useMemo(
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
      checkDestination: store.checkDestination,
    }),
    [state, store, cancelSend],
  );
}

// The send page's Lightning stage: the header's Back as passkey-transfer.tsx wires it (the view's Back, else the
// camera), and the camera, which opens the view again for the next scanned code.
function Page({
  store,
  onCamera,
  cancelSend,
}: {
  store: SparkWalletStore;
  onCamera: () => void;
  cancelSend?: () => void;
}): JSX.Element {
  const wallet = useStoreWallet(store, cancelSend);
  mockSpark.current = { status: 'open', wallet, confirmation: 'passkey' };
  const back = useRef<(() => void) | undefined>(undefined);
  const register = useCallback((run: (() => void) | undefined) => {
    back.current = run;
  }, []);
  const [destination, setDestination] = useState<WalletDestination>();
  const [shown, setShown] = useState(true);
  const camera = (): void => {
    setShown(false);
    onCamera();
  };
  return (
    <>
      <button type="button" onClick={() => (back.current ?? camera)()}>
        Header back
      </button>
      {/* Another page of the wallet: the view goes away without any Back. */}
      <button type="button" onClick={() => setShown(false)}>
        Go home
      </button>
      <button
        type="button"
        onClick={() => {
          const ready = store.getSnapshot().destination;
          if (ready.status === 'ready') setDestination(ready.destination);
          setShown(true);
        }}
      >
        Show the scan
      </button>
      {shown && destination ? (
        <LightningBackContext.Provider value={register}>
          <PasskeySparkSend
            key={destination.normalized}
            destination={destination}
            currency="CHF"
            networks={{ Spark: true, Lightning: true }}
            onBack={camera}
            onDone={() => undefined}
          />
        </LightningBackContext.Provider>
      ) : null}
    </>
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// `held`: a send stays at `preparing` until the case lets it go on. `cancels` false: a package without `cancelSend`.
// `stored`: the invoice has an older unsigned send (fakeSession).
function setup(
  onItsWay = false,
  promptCancelled = false,
  { held = false, cancels = true, strict = false, stored = false } = {},
) {
  const fake = fakeSession(onItsWay, promptCancelled, held, stored);
  const { session, decisions, end, sends, goOn, cancelledEnd, older } = fake;
  const answers: Record<string, WalletDestination> = {
    'code A': answerOf(INVOICE_A, 1000),
    'code B': answerOf(INVOICE_B, 2000),
    'code without an amount': { kind: 'bolt11', family: 'spark', normalized: INVOICE_B },
  };
  const store = new SparkWalletStore({
    session: session as never,
    // A new answer object for each check, as wallet-api's client gives it.
    checkDestination: async (request) => ({ ...answers[request.input] }),
    refreshMs: 0,
  });
  store.start();
  const onCamera = jest.fn();
  const page = <Page store={store} onCamera={onCamera} cancelSend={cancels ? store.cancelSend : undefined} />;
  render(strict ? <StrictMode>{page}</StrictMode> : page);
  return { store, decisions, onCamera, end, sends, goOn, cancelledEnd, older };
}

async function scan(store: SparkWalletStore, input: string): Promise<void> {
  await act(async () => {
    await store.checkDestination(input);
  });
  fireEvent.click(screen.getByRole('button', { name: 'Show the scan' }));
  await settle();
}

// The view of code B prepared its own payment by itself and waits for the user's yes.
function expectOfferOfB(store: SparkWalletStore): void {
  expect(store.getSnapshot().sending).toMatchObject({ stage: 'confirming', request: { destination: INVOICE_B } });
  expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_B);
}

describe('leaving the confirm step of a Lightning payment', () => {
  it('declines the payment by the header Back before the camera opens, and the next code shows its own offer', async () => {
    const { store, decisions, onCamera } = setup();
    await scan(store, 'code A');
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);

    fireEvent.click(screen.getByRole('button', { name: 'Header back' }));
    await settle();
    expect(onCamera).toHaveBeenCalledTimes(1);
    expect(decisions).toEqual([{ request: expect.objectContaining({ destination: INVOICE_A }), decision: false }]);
    expect(store.getSnapshot().sending.stage).not.toBe('confirming');

    await scan(store, 'code B');
    const confirm = screen.getByTestId('passkey-spark-send-confirm');
    expect(confirm).toHaveTextContent(INVOICE_B);
    expect(confirm).not.toHaveTextContent(INVOICE_A);
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
  });

  it('never shows the open confirmation of an earlier code on the view of another: it is declined first', async () => {
    const { store, decisions } = setup();
    await scan(store, 'code A');
    expect(store.getSnapshot().sending.stage).toBe('confirming');

    // The view of code B opens while the payment of code A still waits for its confirmation (a way back that did not
    // decline it): the view does not show A's confirmation, declines it unsigned and starts clean.
    await scan(store, 'code B');
    expect(screen.queryByText(INVOICE_A)).not.toBeInTheDocument();
    expect(decisions).toEqual([{ request: expect.objectContaining({ destination: INVOICE_A }), decision: false }]);
    await settle();
    expectOfferOfB(store);
  });

  it('says that the earlier payment is being closed while it is still on its way', async () => {
    const { store } = setup(false, false, { cancels: false });
    await scan(store, 'code A');
    // Without `cancelSend` nothing starts by itself.
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await settle();
    // The decline of the earlier send has not settled yet in this render: the view waits for it.
    const decline = jest.spyOn(store, 'declineSend').mockImplementation(() => undefined);
    await scan(store, 'code B');
    expect(screen.getByTestId('passkey-spark-send-earlier')).toHaveTextContent(SPARK_SEND_EARLIER);
    decline.mockRestore();
  });

  it('leaves a step without an open payment by the header Back as by its own Back', async () => {
    const { store, decisions, onCamera } = setup();
    await scan(store, 'code without an amount');
    expect(screen.getByTestId('passkey-spark-send-entry')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Header back' }));
    await settle();
    expect(onCamera).toHaveBeenCalledTimes(1);
    expect(decisions).toEqual([]);
  });
});

// A payment with a fixed amount is prepared by itself, so leaving its view before the yes must leave nothing behind.
describe('leaving a payment that is still being prepared', () => {
  it.each(['Header back', 'Go home'])(
    'cancels it by %s, never asks to confirm it, and the same code scanned again is prepared anew',
    async (way) => {
      const { store, decisions, sends, goOn } = setup(false, false, { held: true });
      await scan(store, 'code A');
      expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
      expect(sends()).toBe(1);
      fireEvent.click(screen.getByRole('button', { name: way }));
      await settle();
      expect(store.getSnapshot().sending.stage).toBe('idle');

      await scan(store, 'code A');
      expect(sends()).toBe(2);
      expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
      // The cancelled one is prepared only now: it is closed unconfirmed and shows nothing.
      await act(async () => goOn[0]());
      await settle();
      expect(decisions.filter((entry) => entry.decision !== false)).toEqual([]);
      expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
      await act(async () => goOn[1]());
      await settle();
      expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
      expect(store.getSnapshot().sending.stage).toBe('confirming');
    },
  );

  it('keeps a payment that is already under way when its invoice is scanned, shows nothing of the scan for it, and keeps it when that view is left', async () => {
    const { store, decisions, sends, goOn } = setup(false, false, { held: true });
    // As a payment taken up from the unfinished ones and left while it was prepared: no scan of this page started it.
    await act(async () => {
      void store.send({ destination: INVOICE_A, scanned: 'code A' });
    });
    await scan(store, 'code A');
    expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
    // It names its receiver itself; amount and expiry of this scan stay off the screen.
    const payment = screen.getByTestId('passkey-spark-send-payment');
    expect(payment).toHaveTextContent(INVOICE_A);
    expect(payment).not.toHaveTextContent('1000 sats');
    expect(screen.queryByText('Expires')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Header back' }));
    await settle();
    expect(store.getSnapshot().sending.stage).toBe('preparing');
    await act(async () => goOn[0]());
    await settle();
    expect(store.getSnapshot().sending.stage).toBe('confirming');
    // Scanned once more: its own offer, without the expiry of this scan, which wallet-api did not name for it.
    await scan(store, 'code A');
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
    expect(screen.queryByText('Expires')).not.toBeInTheDocument();
    expect(decisions).toEqual([]);
    expect(sends()).toBe(1);
  });

  it.each([
    ['Header back', 'Try again', 'spark-signer-timeout'],
    ['Go home', 'Try again', 'spark-signer-timeout'],
    ['Header back', 'Show the new offer', 'spark-fee-increased'],
    ['Go home', 'Show the new offer', 'spark-fee-increased'],
    ['Header back', 'the view itself', 'transaction-confirmation-restart'],
    ['Go home', 'the view itself', 'transaction-confirmation-restart'],
  ])('cancels by %s what %s started again after %s, before the wallet shows it', async (way, again, code) => {
    const { store, decisions, end, sends, goOn } = setup(true, false, { held: true });
    await scan(store, 'code A');
    await act(async () => goOn[0]());
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    hold.on = true;
    await act(async () => end({ paid: false, code }));
    // For want of the passkey confirmation the view starts the payment again without a button.
    if (again !== 'the view itself') fireEvent.click(screen.getByRole('button', { name: again }));
    await settle();
    expect(sends()).toBe(2);
    expect(hold.state?.sending.stage).toBe('failed');
    expect(store.getSnapshot().sending.stage).toBe('preparing');

    fireEvent.click(screen.getByRole('button', { name: way }));
    await settle();
    expect(store.getSnapshot().sending.stage).toBe('idle');
    await act(async () => goOn[1]());
    await settle();
    expect(decisions.map((entry) => entry.decision)).toEqual([true, false]);
  });

  // The call of a cancelled send only closes it. However it ends, also when wallet-api answers the send as signed or no
  // longer answers, nothing of it reaches the page: neither the camera nor the payment of the next code.
  const signed = (outcome: string, final: boolean): (() => Promise<unknown>) => {
    const send = {
      id: 'send-cancelled',
      amountSat: 1000,
      feeSat: 1,
      status: outcome === 'pending' ? 'signed' : outcome,
    };
    return () => Promise.resolve({ send, outcome, final, mayPayAgain: false });
  };
  const refused = (code?: string): (() => Promise<unknown>) => {
    return () => Promise.reject(Object.assign(new Error('ended'), code === undefined ? { statusCode: 500 } : { code }));
  };
  const ends: [string, () => Promise<unknown>][] = [
    ['spark-send-cancelled', refused('spark-send-cancelled')],
    ['spark-timeout', refused('spark-timeout')],
    ['spark-session-not-running', refused('spark-session-not-running')],
    ['spark-send-mismatch', refused('spark-send-mismatch')],
    ['the error of a failed read', refused()],
    ['a send that turns out paid', signed('published', true)],
    ['a send that turns out signed and still on its way', signed('pending', false)],
    ['a send that turns out signed, its result unknown', signed('unknown', false)],
  ];
  it.each(
    ends.flatMap(([name, run]) => [
      [name, 'the camera', run] as const,
      [name, 'the view of the next code', run] as const,
    ]),
  )('shows nothing of a cancelled payment whose call ends with %s while %s is open', async (_name, open, run) => {
    const { store, decisions, sends, goOn, cancelledEnd } = setup(false, false, { held: true });
    cancelledEnd.run = run;
    const refresh = jest.spyOn(store as unknown as { refresh: () => Promise<void> }, 'refresh');
    const nothingOfA = (): void => {
      expect(screen.queryByTestId(/^passkey-spark-send-(payment|confirm|failed|done|earlier)/)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText(INVOICE_A)).not.toBeInTheDocument();
    };
    if (open === 'the camera') {
      await scan(store, 'code A');
      fireEvent.click(screen.getByRole('button', { name: 'Header back' }));
      await settle();
      nothingOfA();
      const before = refresh.mock.calls.length;
      await act(async () => goOn[0]());
      await settle();
      nothingOfA();
      expect(store.getSnapshot().sending.stage).toBe('idle');
      expect(refresh.mock.calls.length).toBeGreaterThan(before);
      expect(decisions.map((entry) => entry.decision)).toEqual([false]);
      return;
    }
    await scan(store, 'code A');
    fireEvent.click(screen.getByRole('button', { name: 'Header back' }));
    await settle();
    await scan(store, 'code B');
    expect(sends()).toBe(2);
    const read = refresh.mock.calls.length;

    await act(async () => goOn[0]());
    await settle();
    expect(store.getSnapshot().sending).toMatchObject({ stage: 'preparing', request: { destination: INVOICE_B } });
    expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(INVOICE_A)).not.toBeInTheDocument();
    // wallet-api's list is read again, which names a send that was signed or stayed open.
    expect(refresh.mock.calls.length).toBeGreaterThan(read);

    await act(async () => goOn[1]());
    await settle();
    expectOfferOfB(store);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent('Payment sent');
    expect(decisions.map((entry) => entry.decision)).toEqual([false, true]);
  });

  it('starts one payment for one scan in StrictMode, and signs nothing without the click', async () => {
    const { store, decisions, sends } = setup(false, false, { strict: true });
    await scan(store, 'code A');
    await settle();
    expect(sends()).toBe(1);
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
    expect(decisions).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    expect(decisions.map((entry) => entry.decision)).toEqual([true]);
    expect(sends()).toBe(1);
  });
});

// The scanned invoice has an unsigned send from before the scan (an earlier page load, for example). wallet-api stores no
// second one, and the session goes on with the older one: leaving the view must not close what the scan did not start.
describe('a scanned invoice whose unsigned payment is older than the scan', () => {
  const leaveBy = (way: string): void => {
    const view = way === 'Back' ? within(screen.getByTestId('passkey-spark-send-confirm')) : screen;
    fireEvent.click(view.getByRole('button', { name: way }));
  };

  it.each(['Header back', 'Go home', 'Back'])(
    'keeps that payment open when its offer is left by %s, also by the view of the next scan, which can pay it',
    async (way) => {
      const { store, decisions, sends, older } = setup(false, false, { stored: true });
      for (let round = 0; round < 2; round += 1) {
        await scan(store, 'code A');
        expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
        leaveBy(way);
        await settle();
        expect(screen.queryByTestId('passkey-spark-send-confirm')).not.toBeInTheDocument();
        expect(older.open).toBe(true);
        expect(decisions).toEqual([]);
      }
      await scan(store, 'code A');
      expect(sends()).toBe(1);
      fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
      await settle();
      expect(decisions.map((entry) => entry.decision)).toEqual([true]);
      expect(screen.getByRole('status')).toHaveTextContent('Payment sent');
    },
  );

  it.each(['Header back', 'Go home'])('keeps it open when the view is left by %s while it is prepared', async (way) => {
    const { store, decisions, goOn, older } = setup(false, false, { stored: true, held: true });
    await scan(store, 'code A');
    expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
    leaveBy(way);
    await settle();
    await act(async () => goOn[0]());
    await settle();
    expect(older.open).toBe(true);
    expect(decisions).toEqual([]);
    await scan(store, 'code A');
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
  });

  it('still cancels the next payment when the open one is the cancelled one of the scan before', async () => {
    const { store, decisions, goOn, older } = setup(false, false, { held: true });
    await scan(store, 'code A');
    leaveBy('Header back');
    await settle();
    // Its close takes a while: wallet-api names it for the next scan of the invoice.
    older.open = true;
    older.sendId = 'send-new';
    await scan(store, 'code A');
    leaveBy('Header back');
    await settle();
    expect(store.getSnapshot().sending.stage).toBe('idle');
    await act(async () => goOn.forEach((run) => run()));
    await settle();
    expect(decisions.map((entry) => entry.decision)).toEqual([false, false]);
  });

  it('closes it unsigned once another code is scanned: the wallet is on one payment at a time', async () => {
    const { store, decisions, older } = setup(false, false, { stored: true });
    await scan(store, 'code A');
    leaveBy('Header back');
    await settle();
    expect(older.open).toBe(true);
    await scan(store, 'code B');
    await settle();
    expect(older.open).toBe(false);
    expect(decisions.map((entry) => entry.decision)).toEqual([false]);
    expectOfferOfB(store);
  });

  it('keeps it open when it failed, Try again went on with it, and the view is left', async () => {
    const { store, decisions, end, goOn, older } = setup(true, false, { stored: true, held: true });
    await scan(store, 'code A');
    await act(async () => goOn[0]());
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    await act(async () => end({ paid: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    leaveBy('Header back');
    await settle();
    await act(async () => goOn[1]());
    await settle();
    expect(older.open).toBe(true);
    expect(decisions.map((entry) => entry.decision)).toEqual([true]);
  });

  // The older send ended meanwhile, so what the view starts again is a send of its own, also while the page still shows
  // the failed one.
  it.each([
    ['Try again', 'spark-signer-timeout'],
    ['Show the new offer', 'spark-fee-increased'],
    ['the view itself', 'transaction-confirmation-restart'],
  ])('cancels the new payment %s starts after it ended with %s', async (again, code) => {
    const { store, decisions, end, sends, goOn, older } = setup(true, false, { stored: true, held: true });
    await scan(store, 'code A');
    await act(async () => goOn[0]());
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    older.open = false;
    hold.on = true;
    await act(async () => end({ paid: false, code }));
    if (again !== 'the view itself') fireEvent.click(screen.getByRole('button', { name: again }));
    await settle();
    expect(sends()).toBe(2);
    expect(hold.state?.sending.stage).toBe('failed');
    leaveBy('Header back');
    await settle();
    expect(store.getSnapshot().sending.stage).toBe('idle');
    await act(async () => goOn[1]());
    await settle();
    expect(decisions.map((entry) => entry.decision)).toEqual([true, false]);
  });
});

// A payment the user confirmed is on its way when the header Back leaves its view: the package follows it to its end
// and never closes it, so the view of the next code says that it is on its way and then how it ended, before it offers
// its own payment.
describe('a confirmed payment of an earlier code on its way', () => {
  async function confirmAndLeave(store: SparkWalletStore): Promise<void> {
    await scan(store, 'code A');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    expect(store.getSnapshot().sending.stage).toBe('signing');
    fireEvent.click(screen.getByRole('button', { name: 'Header back' }));
    await settle();
    await scan(store, 'code B');
  }

  it('says that it is on its way, not that it is being closed, and shows that it was sent', async () => {
    const { store, decisions, end } = setup(true);
    await confirmAndLeave(store);

    expect(screen.getByTestId('passkey-spark-send-earlier-on-way')).toHaveTextContent(SPARK_SEND_EARLIER_ON_WAY);
    expect(screen.queryByText(SPARK_SEND_EARLIER)).not.toBeInTheDocument();
    expect(decisions).toEqual([{ request: expect.objectContaining({ destination: INVOICE_A }), decision: true }]);

    await act(async () => end({ paid: true }));
    await settle();
    // Its end stays on the screen: it is not cleared unseen.
    expect(store.getSnapshot().sending.stage).toBe('done');
    const ended = screen.getByTestId('passkey-spark-send-earlier-end');
    expect(ended).toHaveAttribute('data-outcome', 'published');
    expect(ended).toHaveTextContent(SPARK_SEND_EARLIER_SENT);
    expect(ended).toHaveTextContent('1000 sats');
    expect(ended).not.toHaveTextContent(INVOICE_B);

    // Continue: the view of code B starts its own payment.
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await settle();
    expectOfferOfB(store);
  });

  it('shows that it failed, with its sentence, and leaves by Back', async () => {
    const { store, end, onCamera } = setup(true);
    await confirmAndLeave(store);
    await act(async () => end({ paid: false }));
    await settle();

    const ended = screen.getByTestId('passkey-spark-send-earlier-end');
    expect(ended).toHaveAttribute('data-outcome', 'error');
    expect(within(ended).getByRole('alert')).toHaveTextContent('The payment could not be completed');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    const calls = onCamera.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onCamera).toHaveBeenCalledTimes(calls + 1);
  });
});

// A confirmed payment that ends while the camera is open: the view of the next code first sees it done or failed, never
// on its way. It is still the user's confirmed payment, so its end is shown before the next payment, never cleared.
describe('a confirmed payment of an earlier code that ended before the next view saw it', () => {
  async function confirmLeaveAndEnd(
    store: SparkWalletStore,
    end: (ending: Ending) => void,
    ending: Ending,
  ): Promise<void> {
    await scan(store, 'code A');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    // Header Back while Sending: the camera opens, and the payment ends meanwhile.
    fireEvent.click(screen.getByRole('button', { name: 'Header back' }));
    await settle();
    await act(async () => end(ending));
    await settle();
    expect(['done', 'failed']).toContain(store.getSnapshot().sending.stage);
  }

  it('shows that it was sent, never that it is being closed, and keeps it until Continue', async () => {
    const { store, end } = setup(true);
    await confirmLeaveAndEnd(store, end, { paid: true });
    await scan(store, 'code B');

    expect(screen.queryByTestId('passkey-spark-send-earlier')).not.toBeInTheDocument();
    expect(screen.queryByText(SPARK_SEND_EARLIER)).not.toBeInTheDocument();
    const ended = screen.getByTestId('passkey-spark-send-earlier-end');
    expect(ended).toHaveAttribute('data-outcome', 'published');
    expect(ended).toHaveTextContent(SPARK_SEND_EARLIER_SENT);
    expect(store.getSnapshot().sending.stage).toBe('done');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await settle();
    expectOfferOfB(store);
  });

  it('shows that it failed, with its sentence, and leaves by Back', async () => {
    const { store, end, onCamera } = setup(true);
    await confirmLeaveAndEnd(store, end, { paid: false });
    await scan(store, 'code B');

    expect(screen.queryByTestId('passkey-spark-send-earlier')).not.toBeInTheDocument();
    const ended = screen.getByTestId('passkey-spark-send-earlier-end');
    expect(ended).toHaveAttribute('data-outcome', 'error');
    expect(store.getSnapshot().sending.stage).toBe('failed');
    const calls = onCamera.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onCamera).toHaveBeenCalledTimes(calls + 1);
    expect(store.getSnapshot().sending.stage).toBe('idle');
  });

  it('is not shown again once its end was left: the next view of a code starts clean', async () => {
    const { store, end } = setup(true);
    await confirmLeaveAndEnd(store, end, { paid: true });
    await scan(store, 'code B');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await settle();
    expect(screen.queryByTestId('passkey-spark-send-earlier-end')).not.toBeInTheDocument();
    expectOfferOfB(store);
  });
});

// wallet-api ends a confirmed send for want of the passkey (`transaction-confirmation-restart`). The view of its own
// code starts it again once; the view of another code never does: it shows that the earlier payment was not sent and
// needs a new confirmation, with Continue and Back.
describe('an earlier payment that wallet-api ended for a new confirmation', () => {
  const RESTART = { paid: false, code: 'transaction-confirmation-restart' };

  async function confirmAndLeave(store: SparkWalletStore): Promise<void> {
    await scan(store, 'code A');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Header back' }));
    await settle();
  }

  it('is not started again from the view of another code that followed it on its way', async () => {
    const { store, end, sends } = setup(true);
    await confirmAndLeave(store);
    await scan(store, 'code B');
    expect(screen.getByTestId('passkey-spark-send-earlier-on-way')).toHaveTextContent(SPARK_SEND_EARLIER_ON_WAY);

    await act(async () => end(RESTART));
    await settle();
    expect(sends()).toBe(1);
    expect(store.getSnapshot().sending.stage).toBe('failed');
    expect(screen.queryByTestId('passkey-spark-send-earlier-on-way')).not.toBeInTheDocument();
    const ended = screen.getByTestId('passkey-spark-send-earlier-end');
    expect(ended).toHaveAttribute('data-outcome', 'restart');
    expect(within(ended).getByRole('alert')).toHaveTextContent('The payment failed. Nothing was sent.');
    expect(ended).toHaveTextContent(SPARK_SEND_EARLIER_RESTART);
    expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await settle();
    // The second send is the one of code B, not the earlier payment again.
    expect(sends()).toBe(2);
    expectOfferOfB(store);
  });

  it('is not started again when it ended before the view of another code saw it, and leaves by Back', async () => {
    const { store, end, sends, onCamera } = setup(true);
    await confirmAndLeave(store);
    await act(async () => end(RESTART));
    await settle();
    await scan(store, 'code B');

    expect(sends()).toBe(1);
    const ended = screen.getByTestId('passkey-spark-send-earlier-end');
    expect(ended).toHaveAttribute('data-outcome', 'restart');
    const calls = onCamera.mock.calls.length;
    fireEvent.click(within(ended).getByRole('button', { name: 'Back' }));
    expect(onCamera).toHaveBeenCalledTimes(calls + 1);
    expect(sends()).toBe(1);
  });
});

// R2-3: a send whose yes did not lead to a signature is no confirmed one any more. Here the passkey prompt gives nothing,
// Try again repeats the payment with the same request id, and the header Back declines its new confirm step: the view
// of another code closes it as a declined send, never shows it as a payment that could not be completed.
describe('a confirmed payment that went back to its confirm step and was declined', () => {
  it('is cleared as declined by the view of another code', async () => {
    const { store, decisions, sends } = setup(false, true);
    await scan(store, 'code A');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    expect(store.getSnapshot().sending).toMatchObject({ stage: 'failed', code: 'passkey-declined' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
    fireEvent.click(screen.getByRole('button', { name: 'Header back' }));
    await settle();
    expect(sends()).toBe(2);
    expect(decisions.map((entry) => entry.decision)).toEqual([true, false]);

    await scan(store, 'code B');
    expect(screen.queryByTestId('passkey-spark-send-earlier-end')).not.toBeInTheDocument();
    expect(screen.queryByText('The payment could not be completed')).not.toBeInTheDocument();
    expectOfferOfB(store);
  });
});

describe('the code a send was started for', () => {
  const invoice = answerOf(INVOICE_A, 1000);
  const link: WalletDestination = {
    kind: 'lnurlPay',
    family: 'spark',
    normalized: 'https://api.dfx.swiss/v1/lnurlp/pl_1',
  };

  it('is the shown one when the request names its destination or its scanned text', () => {
    expect(namesAnotherCode({ destination: INVOICE_A, scanned: 'code A' }, invoice, 'code A')).toBe(false);
    expect(namesAnotherCode({ lookupId: 'lookup-1', scanned: 'link' }, link, 'link')).toBe(false);
    expect(namesAnotherCode({ lnurlInvoice: { bolt11: INVOICE_B } }, link, 'link')).toBe(false);
    expect(namesAnotherCode({}, invoice, undefined)).toBe(false);
  });

  it('is another one when the request names another destination or scanned text, or pays a lookup for an invoice', () => {
    expect(namesAnotherCode({ destination: INVOICE_B }, invoice, 'code A')).toBe(true);
    expect(namesAnotherCode({ destination: INVOICE_A, scanned: 'code B' }, invoice, 'code A')).toBe(true);
    expect(namesAnotherCode({ lookupId: 'lookup-1' }, invoice, 'code A')).toBe(true);
    expect(namesAnotherCode({ lnurlInvoice: { bolt11: INVOICE_B } }, invoice, 'code A')).toBe(true);
  });
});
