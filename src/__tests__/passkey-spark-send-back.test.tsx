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

function preparedOf(request: SparkWalletSendRequest, id: string, clientRequestId: string): SparkWalletPreparedSend {
  const sats = request.destination === INVOICE_A ? 1000 : 2000;
  return {
    id,
    clientRequestId,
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

// wallet-api as the session sees it: one open send per invoice (`open`, by invoice). A create for an invoice another
// send holds is answered 409 `SparkInvoiceSendOpen` with its id; one with the request id of that send answers it again.
// `gates` hold a request until the case lets it go on, or refuse it. `stored`: the invoice of code A has an unsigned
// send from before the scan, `requested` one that is still being prepared. With `answers.sendId` off the 409 names no send,
// as a wallet-api without the fix of DFXswiss/wallet-api#246 answers.
let ids = 0;
interface OpenSend {
  id: string;
  clientRequestId: string;
  requested?: boolean;
}
function fakeWalletApi(stored?: 'prepared' | 'requested') {
  const open = new Map<unknown, OpenSend>();
  if (stored) {
    open.set(INVOICE_A, { id: 'send-older', clientRequestId: 'request-older', requested: stored === 'requested' });
  }
  const pass = (): Promise<void> => Promise.resolve();
  // `records`: the device's own read of its records, between the answered read of an open send and what follows it.
  const gates = { create: pass, read: pass, records: pass, renew: pass, refuse: pass };
  const answers = { sendId: true };
  const created: string[] = [];
  const api = {
    sparkCreateSend: async ({ destination, clientRequestId }: { destination?: string; clientRequestId: string }) => {
      await gates.create();
      const holder = open.get(destination);
      if (holder?.clientRequestId === clientRequestId) return holder;
      if (holder) {
        const named = answers.sendId ? { sendId: holder.id } : {};
        throw Object.assign(new Error('open'), { statusCode: 409, code: 'SparkInvoiceSendOpen', ...named });
      }
      ids += 1;
      const send = { id: `send-${ids}`, clientRequestId };
      open.set(destination, send);
      created.push(send.id);
      return send;
    },
    sparkSend: async (id: string) => {
      await gates.read();
      const send = [...open.values()].find((candidate) => candidate.id === id);
      return { id, status: !send ? 'refused' : send.requested ? 'requested' : 'prepared' };
    },
    sparkRenewSend: async (id: string) => {
      await gates.renew();
      return { id };
    },
  };
  // Without its row wallet-api holds the invoice no longer.
  const close = (id: string | undefined): void => {
    for (const [invoice, send] of open) if (send.id === id) open.delete(invoice);
  };
  return { api: api as unknown as WalletApi, open, gates, answers, created, close };
}

// A request that waits until the case lets it go on (`pass`) or fails it (`fail`).
function gate() {
  let pass: () => void = () => undefined;
  let fail: (error: unknown) => void = () => undefined;
  const waiting = new Promise<void>((resolve, reject) => {
    pass = resolve;
    fail = reject;
  });
  return {
    wait: () => waiting,
    pass: () => pass(),
    fail: (code: string) => fail(Object.assign(new Error(code), { code })),
  };
}

// A session as the package's: it creates the send, asks the confirm step and ends the send by the user's decision.
// With `onItsWay`, a confirmed send reports `signing` and ends only when the case settles it (`end`).
// An ending that is not paid throws `code` (default spark-signer-timeout, which leaves the send open).
type Ending = { paid: boolean; code?: string };
const cancelledError = (): Error => Object.assign(new Error('cancelled'), { code: 'spark-send-cancelled' });

// With `promptCancelled`, the passkey prompt of the first confirmed send gives nothing (`passkey-declined`), as the
// package ends it; Try again repeats the same payment intent with its request id.
// With `held`, a send stays at `preparing` until the case lets it go on (`goOn`, by its number).
function fakeSession(
  onItsWay = false,
  promptCancelled = false,
  held = false,
  wallet: ReturnType<typeof fakeWalletApi> = fakeWalletApi(),
) {
  // Through the api the app gives the session.
  const api = notingTakenUpSends(wallet.api);
  const decisions: { request: SparkWalletSendRequest; decision: unknown }[] = [];
  const goOn: (() => void)[] = [];
  let next = 0;
  let settleSend: ((ending: Ending) => void) | undefined;
  // How the call of a cancelled send ends: as the package ends it (`spark-send-cancelled`), or as the case sets it.
  const cancelledEnd: { run: () => Promise<unknown> } = { run: () => Promise.reject(cancelledError()) };
  interface Call {
    sendId?: string;
    cancelled: () => boolean;
    done: Promise<void>;
  }
  const calls = new Set<Call>();
  // As `createSend` of the package: it reads the open send wallet-api names and its own records. An open send another call
  // of this session is closing is not taken over: its close is waited for and the request posted again, as for one that
  // was closed before the read. Any other is renewed, unless it is still being prepared, and the call goes on with it. A
  // call cancelled before that does neither, and an answer that names no send ends the call.
  const createSend = async (call: Call, request: SparkWalletSendRequest, clientRequestId: string): Promise<string> => {
    for (;;) {
      if (call.cancelled()) throw cancelledError();
      try {
        return (await api.sparkCreateSend({ destination: request.destination, clientRequestId } as never)).id;
      } catch (error) {
        if (call.cancelled()) throw cancelledError();
        const { sendId } = error as { sendId?: string };
        if (sendId === undefined) throw error;
        const { status } = await api.sparkSend(sendId);
        await wallet.gates.records();
        const closing = [...calls].find((other) => other !== call && other.sendId === sendId && other.cancelled());
        while (closing && calls.has(closing) && !call.cancelled()) {
          await Promise.race([closing.done, new Promise((resolve) => setTimeout(resolve, 0))]);
        }
        if (call.cancelled()) throw cancelledError();
        if (closing || (status as string) === 'refused') continue;
        call.sendId = sendId;
        if (status !== 'requested') await api.sparkRenewSend(sendId);
        return sendId;
      }
    }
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
      const first = next === 1;
      // Ids are unique in the file, as the package's are: the marks of confirmed sends outlive a case. A repeated payment
      // intent keeps its request id.
      ids += 1;
      const clientRequestId = request.clientRequestId ?? `request-${ids}`;
      let end: () => void = () => undefined;
      const call: Call = { cancelled: options.cancelled, done: new Promise((resolve) => (end = resolve)) };
      calls.add(call);
      try {
        // As the package's session: the request id is reported before the send is created, its id once there is one.
        options.onProgress({ stage: 'creating', clientRequestId });
        const sendId = await createSend(call, request, clientRequestId);
        call.sendId = sendId;
        const prepared = preparedOf(request, sendId, clientRequestId);
        options.onProgress({ stage: 'preparing', clientRequestId, sendId });
        if (held) await new Promise<void>((resolve) => goOn.push(resolve));
        // As the package's session: a cancelled send is never offered, and only its call goes on, until it is closed.
        const decision = options.cancelled()
          ? false
          : await confirm(prepared, { passkeyRequired: false, approve: () => undefined });
        decisions.push({ request, decision });
        if (decision !== true && options.cancelled()) {
          await wallet.gates.refuse().then(
            () => wallet.close(sendId),
            // The refusal did not arrive: the send stays open, and the call ends all the same.
            () => undefined,
          );
          return await cancelledEnd.run();
        }
        if (decision !== true) {
          wallet.close(sendId);
          throw Object.assign(new Error('declined'), { code: 'user-declined' });
        }
        if (promptCancelled && first) {
          wallet.close(sendId);
          throw Object.assign(new Error('The passkey did not confirm'), { code: 'passkey-declined' });
        }
        if (onItsWay) {
          options.onProgress({ stage: 'signing', clientRequestId, sendId });
          const ending = await new Promise<Ending>((resolve) => {
            settleSend = resolve;
          });
          const code = ending.code ?? 'spark-signer-timeout';
          if (ending.paid || code !== 'spark-signer-timeout') wallet.close(sendId);
          if (!ending.paid) throw Object.assign(new Error('failed'), { code });
        }
        wallet.close(sendId);
        return {
          send: { id: sendId, amountSat: prepared.amountSat, feeSat: prepared.feeSat },
          outcome: 'published',
          final: true,
          mayPayAgain: false,
        };
      } finally {
        calls.delete(call);
        end();
      }
    },
  };
  const end = (ending: Ending): void => settleSend?.(ending);
  return { session, decisions, end, sends: () => next, goOn, cancelledEnd, wallet };
}

// While `on`, the page keeps the first state of `stage` it gets: what the store starts from it is not published yet.
const hold: { on: boolean; stage: string; state?: ReturnType<SparkWalletStore['getSnapshot']> } = {
  on: false,
  stage: 'failed',
};
const release = (): void => {
  hold.on = false;
  hold.stage = 'failed';
  hold.state = undefined;
};
afterEach(release);
function publishedState(store: SparkWalletStore): ReturnType<SparkWalletStore['getSnapshot']> {
  const state = store.getSnapshot();
  if (hold.on && !hold.state && state.sending.stage === hold.stage) hold.state = state;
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
// `stored`: the invoice has an older unsigned send. `wallet`: the wallet-api of an earlier session (fakeWalletApi).
function setup(
  onItsWay = false,
  promptCancelled = false,
  {
    held = false,
    cancels = true,
    strict = false,
    stored,
    wallet = fakeWalletApi(stored),
  }: {
    held?: boolean;
    cancels?: boolean;
    strict?: boolean;
    stored?: 'prepared' | 'requested';
    wallet?: ReturnType<typeof fakeWalletApi>;
  } = {},
) {
  const fake = fakeSession(onItsWay, promptCancelled, held, wallet);
  const { session, decisions, end, sends, goOn, cancelledEnd } = fake;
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
  const { unmount } = render(strict ? <StrictMode>{page}</StrictMode> : page);
  return { store, decisions, onCamera, end, sends, goOn, cancelledEnd, wallet, unmount };
}

async function scan(store: SparkWalletStore, input: string): Promise<void> {
  await act(async () => {
    await store.checkDestination(input);
  });
  fireEvent.click(screen.getByRole('button', { name: 'Show the scan' }));
  await settle();
}

// Leaves the view by the header, by another page, or by the Back of the offer.
function leaveBy(way: string): void {
  const view = way === 'Back' ? within(screen.getByTestId('passkey-spark-send-confirm')) : screen;
  fireEvent.click(view.getByRole('button', { name: way }));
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
  const olderOpen = (wallet: ReturnType<typeof fakeWalletApi>): boolean =>
    wallet.open.get(INVOICE_A)?.id === 'send-older';

  it.each(['Header back', 'Go home', 'Back'])(
    'keeps that payment open when its offer is left by %s, also by the view of the next scan, which can pay it',
    async (way) => {
      const { store, decisions, sends, wallet } = setup(false, false, { stored: 'prepared' });
      for (let round = 0; round < 2; round += 1) {
        await scan(store, 'code A');
        expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
        leaveBy(way);
        await settle();
        expect(screen.queryByTestId('passkey-spark-send-confirm')).not.toBeInTheDocument();
        expect(olderOpen(wallet)).toBe(true);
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
    const { store, decisions, goOn, wallet } = setup(false, false, { stored: 'prepared', held: true });
    await scan(store, 'code A');
    expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
    leaveBy(way);
    await settle();
    await act(async () => goOn[0]());
    await settle();
    expect(olderOpen(wallet)).toBe(true);
    expect(decisions).toEqual([]);
    await scan(store, 'code A');
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
  });

  it.each(['Header back', 'Go home'])(
    'keeps it open when the view is left by %s while the session renews it, before its id is known',
    async (way) => {
      const { store, decisions, wallet } = setup(false, false, { stored: 'prepared' });
      const renewal = gate();
      wallet.gates.renew = renewal.wait;
      await scan(store, 'code A');
      expect(store.getSnapshot().sending).toMatchObject({ stage: 'checking', request: { destination: INVOICE_A } });
      leaveBy(way);
      await settle();
      await act(async () => renewal.pass());
      await settle();
      expect(olderOpen(wallet)).toBe(true);
      expect(decisions).toEqual([]);
      await scan(store, 'code A');
      expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
    },
  );

  it('keeps one open that wallet-api was still preparing, which the session does not renew', async () => {
    const { store, decisions, goOn, wallet } = setup(false, false, { stored: 'requested', held: true });
    await scan(store, 'code A');
    leaveBy('Header back');
    await settle();
    await act(async () => goOn[0]());
    await settle();
    expect(olderOpen(wallet)).toBe(true);
    expect(decisions).toEqual([]);
  });

  // The session has taken it up without a further request, and the page still shows the state before its id.
  it.each(['Header back', 'Go home'])(
    'keeps one open that wallet-api was still preparing when the view is left by %s before it names that payment',
    async (way) => {
      const { store, decisions, goOn, wallet } = setup(false, false, { stored: 'requested', held: true });
      const close = jest.spyOn(wallet.gates, 'refuse');
      hold.stage = 'checking';
      hold.on = true;
      await scan(store, 'code A');
      expect(hold.state?.sending).toMatchObject({ stage: 'checking', request: { destination: INVOICE_A } });
      expect(hold.state?.sending).not.toHaveProperty('sendId');
      expect(store.getSnapshot().sending).toMatchObject({ stage: 'preparing', sendId: 'send-older' });
      leaveBy(way);
      await settle();
      release();
      await act(async () => goOn[0]());
      await settle();
      expect(close).not.toHaveBeenCalled();
      expect(olderOpen(wallet)).toBe(true);
      expect(decisions).toEqual([]);
      await scan(store, 'code A');
      expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
    },
  );

  // Between two requests of the session: wallet-api has not answered the read of the open send yet, or it has, and the
  // session has not gone on from it.
  it.each(
    (['prepared', 'requested'] as const).flatMap((stored) => [[stored, 'read'] as const, [stored, 'records'] as const]),
  )('keeps a %s one open when the view is left during the step "%s" of the session', async (stored, step) => {
    const { store, decisions, wallet } = setup(false, false, { stored });
    const close = jest.spyOn(wallet.gates, 'refuse');
    const waiting = gate();
    wallet.gates[step] = waiting.wait;
    await scan(store, 'code A');
    expect(store.getSnapshot().sending).toMatchObject({ stage: 'checking' });
    leaveBy('Header back');
    await settle();
    // Nothing was taken up while the read is unanswered: the page is free at once.
    expect(store.getSnapshot().sending.stage).toBe(step === 'read' ? 'idle' : 'checking');
    await act(async () => waiting.pass());
    await settle();
    expect(close).not.toHaveBeenCalled();
    expect(olderOpen(wallet)).toBe(true);
    expect(wallet.created).toEqual([]);
    expect(decisions).toEqual([]);
  });

  it('prepares it again by Try again after it was left, scanned again and failed: the leaving before says nothing of it', async () => {
    const { store, end, sends, wallet } = setup(true, false, { stored: 'prepared' });
    await scan(store, 'code A');
    leaveBy('Header back');
    await settle();
    await scan(store, 'code A');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    await act(async () => end({ paid: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(sends()).toBe(2);
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
    expect(olderOpen(wallet)).toBe(true);
  });

  it('closes it unsigned once another code is scanned: the wallet is on one payment at a time', async () => {
    const { store, decisions, wallet } = setup(false, false, { stored: 'prepared' });
    await scan(store, 'code A');
    leaveBy('Header back');
    await settle();
    expect(olderOpen(wallet)).toBe(true);
    await scan(store, 'code B');
    await settle();
    expect(olderOpen(wallet)).toBe(false);
    expect(decisions.map((entry) => entry.decision)).toEqual([false]);
    expectOfferOfB(store);
  });

  it('keeps it open when it failed, Try again went on with it, and the view is left', async () => {
    const { store, decisions, end, goOn, wallet } = setup(true, false, { stored: 'prepared', held: true });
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
    expect(olderOpen(wallet)).toBe(true);
    expect(decisions.map((entry) => entry.decision)).toEqual([true]);
  });

  // Nothing of the new attempt is known yet when it is left: it ends there, and the older payment is left alone.
  it('cancels what Try again started when it is left before wallet-api answered, and keeps the older payment open', async () => {
    const { store, end, wallet } = setup(true, false, { stored: 'prepared' });
    await scan(store, 'code A');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    await act(async () => end({ paid: false }));
    const create = gate();
    wallet.gates.create = create.wait;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    leaveBy('Header back');
    await settle();
    expect(store.getSnapshot().sending.stage).toBe('idle');
    await act(async () => create.pass());
    await settle();
    expect(olderOpen(wallet)).toBe(true);
    expect(wallet.created).toEqual([]);
  });

  // The older send ended meanwhile, so what the view starts again is a send of its own, also while the page still shows
  // the failed one.
  it.each([
    ['Try again', 'spark-signer-timeout'],
    ['Show the new offer', 'spark-fee-increased'],
    ['the view itself', 'transaction-confirmation-restart'],
  ])('cancels the new payment %s starts after it ended with %s', async (again, code) => {
    const { store, decisions, end, sends, goOn, wallet } = setup(true, false, { stored: 'prepared', held: true });
    await scan(store, 'code A');
    await act(async () => goOn[0]());
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    wallet.open.clear();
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

// A cancelled payment holds its invoice until wallet-api has closed it. The session waits for that close before the next
// payment of the invoice, and then goes on with what wallet-api answers: a send of its own, or, when the close did not
// arrive, the send that is still open, which is then an older payment like any other. A second scan left meanwhile is
// cancelled when the session posts it again, since only then it is known to have no older payment.
describe('the same invoice scanned again after its payment was cancelled', () => {
  type Setup = ReturnType<typeof setup>;

  // Code A was scanned and left at its offer, and the close of its payment waits for the case.
  async function leftWithItsCloseHeld(): Promise<Setup & { close: ReturnType<typeof gate>; first: string }> {
    const page = setup();
    const close = gate();
    page.wallet.gates.refuse = close.wait;
    await scan(page.store, 'code A');
    leaveBy('Header back');
    await settle();
    expect(page.store.getSnapshot().sending.stage).toBe('idle');
    const [first] = page.wallet.created;
    expect(page.wallet.open.get(INVOICE_A)?.id).toBe(first);
    return { ...page, close, first };
  }
  async function closes(run: () => void): Promise<void> {
    await act(async () => run());
    await settle();
    await settle();
  }

  it.each(['Header back', 'Go home'])(
    'creates nothing for the second scan when it is left by %s while the close is on its way',
    async (way) => {
      const { store, close, wallet } = await leftWithItsCloseHeld();
      await scan(store, 'code A');
      expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
      leaveBy(way);
      await settle();
      await closes(close.pass);
      expect(store.getSnapshot().sending.stage).toBe('idle');
      expect(wallet.created).toHaveLength(1);
      expect(wallet.open.size).toBe(0);
    },
  );

  it.each([
    ['code A', INVOICE_A],
    ['code B', INVOICE_B],
  ])(
    'cancels only the second scan when it was left while the close is on its way: %s scanned after it is prepared',
    async (code, invoice) => {
      const { store, close, wallet, decisions, sends } = await leftWithItsCloseHeld();
      await scan(store, 'code A');
      leaveBy('Header back');
      await settle();
      await scan(store, code);
      expect(sends()).toBe(2);
      await closes(close.pass);
      expect(sends()).toBe(3);
      expect(store.getSnapshot().sending).toMatchObject({ stage: 'confirming', request: { destination: invoice } });
      expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(invoice);
      // The first scan's and this one: nothing was created for the second.
      expect(wallet.created).toHaveLength(2);
      expect([...wallet.open.keys()]).toEqual([invoice]);
      expect(decisions.map((entry) => entry.decision)).toEqual([false]);
    },
  );

  it('keeps the payment open whose close failed after the second scan was left as well', async () => {
    const { store, close, first, wallet } = await leftWithItsCloseHeld();
    await scan(store, 'code A');
    leaveBy('Header back');
    await settle();
    const refusals = jest.spyOn(wallet.gates, 'refuse');
    await closes(() => close.fail('NetworkError'));
    // The session posts the payment again, which is left: it is not created, and the open one is not taken up.
    expect(store.getSnapshot().sending.stage).toBe('idle');
    expect(refusals).not.toHaveBeenCalled();
    expect(wallet.open.get(INVOICE_A)?.id).toBe(first);
    expect(wallet.created).toEqual([first]);
  });

  it('creates nothing for the second scan either when the first was left before the page knew its request id', async () => {
    const { store, wallet } = setup();
    const close = gate();
    wallet.gates.refuse = close.wait;
    await act(async () => {
      await store.checkDestination('code A');
    });
    hold.stage = 'idle';
    hold.on = true;
    fireEvent.click(screen.getByRole('button', { name: 'Show the scan' }));
    await settle();
    expect(wallet.created).toHaveLength(1);
    expect(hold.state?.sending).toEqual({ stage: 'idle' });
    leaveBy('Header back');
    await settle();
    release();
    expect(store.getSnapshot().sending.stage).toBe('idle');

    await scan(store, 'code A');
    leaveBy('Header back');
    await settle();
    await closes(close.pass);
    expect(store.getSnapshot().sending.stage).toBe('idle');
    expect(wallet.created).toHaveLength(1);
    expect(wallet.open.size).toBe(0);
  });

  it.each(['before', 'after'])(
    'pays it by a send of its own when the close arrived %s the second scan, and cancels that one when it is left',
    async (when) => {
      const { store, close, wallet, decisions } = await leftWithItsCloseHeld();
      if (when === 'before') await closes(close.pass);
      await scan(store, 'code A');
      if (when === 'after') await closes(close.pass);
      expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
      expect(wallet.created).toHaveLength(2);
      leaveBy('Back');
      await settle();
      expect(wallet.open.size).toBe(0);
      expect(decisions.map((entry) => entry.decision)).toEqual([false, false]);
    },
  );

  // Refused by wallet-api, failed on the way, or not prepared within the time the package waits (its call then ends
  // with `spark-timeout`): the app sees the same, a call that ended and a send that is still open.
  it.each(
    ['SparkSendNotOpen', 'NetworkError', 'spark-timeout'].flatMap((code) => [
      [code, 'before'],
      [code, 'after'],
    ]),
  )(
    'keeps the payment open whose close ended with %s %s the second scan, which goes on with it as an older one',
    async (code, when) => {
      const { store, close, first, wallet, decisions, cancelledEnd } = await leftWithItsCloseHeld();
      cancelledEnd.run = () => Promise.reject(Object.assign(new Error(code), { code }));
      if (when === 'before') await closes(() => close.fail(code));
      await scan(store, 'code A');
      if (when === 'after') await closes(() => close.fail(code));
      expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
      leaveBy('Header back');
      await settle();
      expect(wallet.open.get(INVOICE_A)?.id).toBe(first);
      expect(wallet.created).toEqual([first]);
      expect(decisions.map((entry) => entry.decision)).toEqual([false]);
    },
  );

  // A session that ends closes nothing any more: what it left open is an older payment for the session after it.
  it('keeps the payment open whose close the end of its session cut off, when the next session goes on with it', async () => {
    const { store, unmount, first, wallet } = await leftWithItsCloseHeld();
    unmount();
    store.dispose();

    const next = setup(false, false, { wallet });
    await scan(next.store, 'code A');
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
    leaveBy('Header back');
    await settle();
    expect(wallet.open.get(INVOICE_A)?.id).toBe(first);
    expect(wallet.created).toEqual([first]);
    expect(next.decisions).toEqual([]);
  });
});

// A wallet-api that names no send in its 409 (DFXswiss/wallet-api#246): the session can neither wait for the close nor go on
// with the open payment. The page says so, and nothing is offered, signed or closed.
describe('a scanned invoice whose open payment wallet-api does not name', () => {
  const refused = (): void => {
    const failed = screen.getByTestId('passkey-spark-send-failed');
    expect(failed).toHaveAttribute('data-code', 'SparkInvoiceSendOpen');
    expect(within(failed).getByRole('alert')).toHaveTextContent('This invoice is already being paid.');
    expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show the payment that is on its way' })).not.toBeInTheDocument();
  };

  it.each(['Header back', 'Go home'])(
    'says that the invoice is being paid, also after Try again, and leaves the older payment open by %s',
    async (way) => {
      const { store, decisions, wallet, sends } = setup(false, false, { stored: 'prepared' });
      wallet.answers.sendId = false;
      const close = jest.spyOn(wallet.gates, 'refuse');
      await scan(store, 'code A');
      refused();
      expect(sends()).toBe(1);
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await settle();
      refused();
      leaveBy(way);
      await settle();
      expect(wallet.open.get(INVOICE_A)?.id).toBe('send-older');
      expect(wallet.created).toEqual([]);
      expect(close).not.toHaveBeenCalled();
      expect(decisions).toEqual([]);
    },
  );

  it('says so while the cancelled payment of the scan before is closing, and prepares a new one by Try again after that', async () => {
    const { store, decisions, wallet } = setup();
    wallet.answers.sendId = false;
    const close = gate();
    wallet.gates.refuse = close.wait;
    await scan(store, 'code A');
    leaveBy('Header back');
    await settle();
    await scan(store, 'code A');
    refused();
    expect(wallet.created).toHaveLength(1);

    await act(async () => close.pass());
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);
    expect(wallet.created).toHaveLength(2);
    leaveBy('Back');
    await settle();
    expect(wallet.open.size).toBe(0);
    expect(decisions.map((entry) => entry.decision)).toEqual([false, false]);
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
