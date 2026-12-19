// Leaving the confirm step of a Lightning payment and scanning another code, with the real Spark wallet store of
// @dfx.swiss/react (SparkWalletStore) and a session that prepares every send and waits for the user's decision, as the
// package's session does. The page header's Back is the one of the send page (passkey-send-back.ts): the Lightning
// view takes it over, so a payment that waits for its confirmation is declined before the camera opens again, and a
// view of another scanned code never shows the confirmation of the earlier one.
import type { SparkWalletPreparedSend, SparkWalletSendRequest, WalletDestination } from '@dfx.swiss/core';
import { SparkWalletStore } from '@dfx.swiss/react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useMemo, useRef, useState, useSyncExternalStore, type JSX } from 'react';

const mockSpark: { current: unknown } = { current: undefined };

jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useWalletApi: () => ({ getPrices: () => Promise.resolve(undefined) }),
}));
jest.mock('../components/home/wallet/passkey-spark', () => ({
  usePasskeySpark: () => mockSpark.current,
  sparkStatusText: () => undefined,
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
  scannedReceiver: (paid: { invoice: string }) => paid.invoice,
}));

import PasskeySparkSend, { namesAnotherCode, SPARK_SEND_EARLIER } from '../components/home/wallet/passkey-spark-send';
import { LightningBackContext } from '../components/home/wallet/passkey-send-back';

const INVOICE_A = `lnbc10u1p${'a'.repeat(120)}`;
const INVOICE_B = `lnbc20u1p${'b'.repeat(120)}`;
const answerOf = (invoice: string, sats: number): WalletDestination => ({
  kind: 'bolt11',
  family: 'spark',
  normalized: invoice,
  amountSats: sats,
  amountSource: 'invoice',
});

function preparedOf(request: SparkWalletSendRequest, id: string): SparkWalletPreparedSend {
  const sats = request.destination === INVOICE_A ? 1000 : 2000;
  return {
    id,
    clientRequestId: `request-${id}`,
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
function fakeSession() {
  const decisions: { request: SparkWalletSendRequest; decision: unknown }[] = [];
  let next = 0;
  const session = {
    sessionState: { status: 'running', attempt: 0 },
    on: () => () => undefined,
    state: () => new Promise(() => undefined),
    payments: () => new Promise(() => undefined),
    sends: () => new Promise(() => undefined),
    send: async (
      request: SparkWalletSendRequest,
      confirm: (prepared: SparkWalletPreparedSend, approval: unknown) => Promise<unknown>,
    ) => {
      next += 1;
      const prepared = preparedOf(request, `send-${next}`);
      const decision = await confirm(prepared, { passkeyRequired: false, approve: () => undefined });
      decisions.push({ request, decision });
      if (decision !== true) throw Object.assign(new Error('declined'), { code: 'user-declined' });
      return { send: { id: prepared.id }, outcome: 'published', final: true, mayPayAgain: false };
    },
  };
  return { session, decisions };
}

function useStoreWallet(store: SparkWalletStore) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return useMemo(
    () => ({
      ...state,
      send: store.send,
      sendDestination: store.sendDestination,
      confirmSend: store.confirmSend,
      declineSend: store.declineSend,
      renewSend: store.renewSend,
      retrySend: store.retrySend,
      followSend: store.followSend,
      resetSend: store.resetSend,
      resumeSend: store.resumeSend,
      declineOpenSend: store.declineOpenSend,
      checkDestination: store.checkDestination,
    }),
    [state, store],
  );
}

// The send page's Lightning stage: the header's Back as passkey-transfer.tsx wires it (the view's Back, else the
// camera), and the camera, which opens the view again for the next scanned code.
function Page({ store, onCamera }: { store: SparkWalletStore; onCamera: () => void }): JSX.Element {
  const wallet = useStoreWallet(store);
  mockSpark.current = { status: 'open', wallet };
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

function setup() {
  const { session, decisions } = fakeSession();
  const answers: Record<string, WalletDestination> = {
    'code A': answerOf(INVOICE_A, 1000),
    'code B': answerOf(INVOICE_B, 2000),
  };
  const store = new SparkWalletStore({
    session: session as never,
    checkDestination: async (request) => answers[request.input],
    refreshMs: 0,
  });
  store.start();
  const onCamera = jest.fn();
  render(<Page store={store} onCamera={onCamera} />);
  return { store, decisions, onCamera };
}

async function scan(store: SparkWalletStore, input: string): Promise<void> {
  await act(async () => {
    await store.checkDestination(input);
  });
  fireEvent.click(screen.getByRole('button', { name: 'Show the scan' }));
  await settle();
}

describe('leaving the confirm step of a Lightning payment', () => {
  it('declines the payment by the header Back before the camera opens, and the next code shows its own offer', async () => {
    const { store, decisions, onCamera } = setup();
    await scan(store, 'code A');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await settle();
    expect(screen.getByTestId('passkey-spark-send-confirm')).toHaveTextContent(INVOICE_A);

    fireEvent.click(screen.getByRole('button', { name: 'Header back' }));
    await settle();
    expect(onCamera).toHaveBeenCalledTimes(1);
    expect(decisions).toEqual([{ request: expect.objectContaining({ destination: INVOICE_A }), decision: false }]);
    expect(store.getSnapshot().sending.stage).not.toBe('confirming');

    await scan(store, 'code B');
    expect(screen.queryByTestId('passkey-spark-send-confirm')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await settle();
    const confirm = screen.getByTestId('passkey-spark-send-confirm');
    expect(confirm).toHaveTextContent(INVOICE_B);
    expect(confirm).not.toHaveTextContent(INVOICE_A);
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
  });

  it('never shows the open confirmation of an earlier code on the view of another: it is declined first', async () => {
    const { store, decisions } = setup();
    await scan(store, 'code A');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await settle();
    expect(store.getSnapshot().sending.stage).toBe('confirming');

    // The view of code B opens while the payment of code A still waits for its confirmation (a way back that did not
    // decline it): the view does not show A's confirmation, declines it unsigned and starts clean.
    await scan(store, 'code B');
    expect(screen.queryByText(INVOICE_A)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();
    expect(decisions).toEqual([{ request: expect.objectContaining({ destination: INVOICE_A }), decision: false }]);
    await settle();
    expect(store.getSnapshot().sending.stage).toBe('idle');
    expect(screen.getByTestId('passkey-spark-send-entry')).toHaveTextContent(INVOICE_B);
  });

  it('says that the earlier payment is being closed while it is still on its way', async () => {
    const { store } = setup();
    await scan(store, 'code A');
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
    await scan(store, 'code A');
    fireEvent.click(screen.getByRole('button', { name: 'Header back' }));
    await settle();
    expect(onCamera).toHaveBeenCalledTimes(1);
    expect(decisions).toEqual([]);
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
