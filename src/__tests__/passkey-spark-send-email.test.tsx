// The Lightning send of an e-mail account (owner decision of 2026-12-15, CONTRIBUTING.md: an e-mail user never reads
// "confirm with your passkey"). The page runs inside the real Spark scope (passkey-spark.tsx) of an open session of the
// shape an e-mail account has after its sign-in (wallet-api token and account, the key ring, `email` and its password
// wallet, no passkey credential), with the real Spark wallet store of @dfx.swiss/react on a session that asks the
// confirmation as the package does for the e-mail password gate (`passkeyRequired` of its approval). The same flow of a
// passkey session keeps the passkey's words.
import type { SparkWalletPreparedSend, SparkWalletSendRequest, WalletDestination } from '@dfx.swiss/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { JSX } from 'react';

const mockStore: { current: unknown } = { current: undefined };
// `cancelSend` of the wallet; undefined as in a package without it, where a payment waits for Continue.
const mockCancelSend: { current?: jest.Mock } = {};

// The package's hook, bound to the real store of the package (useSparkWallet is that binding); the store starts with
// the session the scope hands it. Only the HTTP routes of wallet-api are not there.
jest.mock('@dfx.swiss/react', () => {
  const actual = jest.requireActual('@dfx.swiss/react');
  const react = jest.requireActual('react');
  // Stable per test file, as useWalletApi's routes are per token.
  const walletApi = {
    getPrices: () => Promise.resolve(undefined),
    createLnurlLookup: () => Promise.resolve(undefined),
    getLnurlLookup: () => Promise.resolve(undefined),
    renewLnurlLookup: () => Promise.resolve(undefined),
  };
  return {
    ...actual,
    useWalletApi: () => walletApi,
    useSparkWallet: (session: unknown) => {
      const store = react.useMemo(
        () =>
          new actual.SparkWalletStore({
            session,
            checkDestination: async (request: { input: string }) => mockAnswers[request.input],
            refreshMs: 0,
          }),
        [session],
      );
      mockStore.current = store;
      react.useEffect(() => {
        store.start();
        return () => store.dispose();
      }, [store]);
      const state = react.useSyncExternalStore(store.subscribe, store.getSnapshot);
      return react.useMemo(
        () => ({
          ...state,
          refresh: store.refresh,
          send: store.send,
          sendDestination: store.sendDestination,
          confirmSend: store.confirmSend,
          declineSend: store.declineSend,
          cancelSend: mockCancelSend.current,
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
    },
  };
});
// The scope shows the handbook's session instead of building the device's own (outside production builds), so the
// wallet client builds nothing here.
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => {
    throw new Error('no device session in this test');
  },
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
  scannedInvoiceExpiresAt: () => undefined,
  scannedReceiver: (paid: { invoice: string }) => paid.invoice,
}));

import type { SparkWalletStore } from '@dfx.swiss/react';
import { PASSKEY_CONFIRM_PASSWORD_INTRO } from '../components/home/wallet/passkey-confirm-password';
import {
  PASSKEY_ERROR_PASSWORD_CONFIRMATION_CANCELLED,
  PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
} from '../components/home/wallet/passkey-error-text';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import { PasskeySparkScope, usePasskeySpark } from '../components/home/wallet/passkey-spark';
import PasskeySparkSend, {
  PASSKEY_PROMPT,
  PASSKEY_REQUIRED_HINT,
  PASSKEY_RESTART,
  PASSWORD_REQUIRED_HINT,
  PASSWORD_RESTART,
  SPARK_SEND_FAILED,
} from '../components/home/wallet/passkey-spark-send';

const INVOICE = `lnbc10u1p${'a'.repeat(120)}`;
const mockAnswers: Record<string, WalletDestination> = {
  'code A': { kind: 'bolt11', family: 'spark', normalized: INVOICE, amountSats: 1000, amountSource: 'invoice' },
  'code B': { kind: 'bolt11', family: 'spark', normalized: INVOICE, amountSats: 1000, amountSource: 'invoice' },
};
const SPARK_ON = { families: { spark: true }, sparkNetwork: 'regtest', networks: { Spark: true, Lightning: true } };
const keys = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;

// An e-mail account as the wallet client opens it (openWithPassword of wallet-client.ts): no passkey credential, its
// e-mail address and its password wallet. The password wallet is not used here: the session below stands in for the
// package's gate.
const emailSession: OpenPasskey = {
  token: 'email-token',
  accountId: 'account-1',
  bitcoinNetwork: 'regtest',
  keys,
  email: { address: 'person@example.com' },
  password: {} as NonNullable<OpenPasskey['password']>,
};
// A passkey account: the credential that opened it, no e-mail.
const passkeySession: OpenPasskey = {
  token: 'passkey-token',
  accountId: 'account-1',
  bitcoinNetwork: 'regtest',
  keys,
  credentialId: 'AQID',
};

type Ending = { kind: 'hold' } | { kind: 'fail'; error: Record<string, unknown> } | { kind: 'restart' };

// A session as the package's: it prepares the send, asks the confirm step with the approval of the session's gate (the
// confirmation is asked: `passkeyRequired`), reports `verifying` after the yes and then ends as the case says. A
// restart ends the first attempt with `transaction-confirmation-restart` before the user is asked.
function gatedSession(ending: Ending) {
  let attempts = 0;
  return {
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
      attempts += 1;
      const clientRequestId = `request-${attempts}`;
      const sendId = `send-${attempts}`;
      if (ending.kind === 'restart' && attempts === 1) {
        throw Object.assign(new Error('restart'), { code: 'transaction-confirmation-restart' });
      }
      const prepared = {
        id: sendId,
        clientRequestId,
        destination: { kind: 'bolt11', invoice: request.destination as string, amountSats: 1000 },
        amountSat: 1000,
        feeSat: 1,
        totalSat: 1001,
        swapSats: null,
        amountFiat: null,
        rate: null,
        invoiceExpiresAt: null,
        expiresAt: '2099-01-01T00:00:00.000Z',
        renewals: 0,
      } as unknown as SparkWalletPreparedSend;
      const decision = await confirm(prepared, { passkeyRequired: true, approve: () => undefined });
      if (decision !== true) throw Object.assign(new Error('declined'), { code: 'user-declined' });
      options.onProgress({ stage: 'verifying', clientRequestId, sendId });
      if (ending.kind === 'fail') throw Object.assign(new Error('refused'), ending.error);
      return new Promise(() => undefined);
    },
  };
}

function Page(): JSX.Element | null {
  const spark = usePasskeySpark();
  if (spark?.status !== 'open' || spark.wallet.destination.status !== 'ready') return null;
  return (
    <PasskeySparkSend
      destination={spark.wallet.destination.destination}
      currency="CHF"
      networks={{ Spark: true, Lightning: true }}
      onBack={() => undefined}
      onDone={() => undefined}
    />
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// The scope of the open session with the case's session, the scan of code A and Continue: the confirm step.
async function confirmStep(open: OpenPasskey, ending: Ending): Promise<HTMLElement> {
  window.__dfxHandbookSpark = gatedSession(ending) as unknown as NonNullable<Window['__dfxHandbookSpark']>;
  const view = render(
    <PasskeySparkScope open={open} config={SPARK_ON}>
      <Page />
    </PasskeySparkScope>,
  );
  await settle();
  await act(async () => {
    await (mockStore.current as SparkWalletStore).checkDestination('code A');
  });
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await settle();
  return view.container;
}

afterEach(() => {
  delete window.__dfxHandbookSpark;
  mockCancelSend.current = undefined;
});

describe('the Lightning send of an e-mail account', () => {
  it('names its wallet password and no passkey on the confirm step and while the confirmation is asked', async () => {
    const page = await confirmStep(emailSession, { kind: 'hold' });
    expect(screen.getByTestId('passkey-spark-send-confirm')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-send-passkey-asked')).toHaveTextContent(PASSWORD_REQUIRED_HINT);
    expect(page).not.toHaveTextContent(/passkey/i);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    expect(screen.getByTestId('passkey-spark-send-verifying')).toHaveTextContent(PASSWORD_REQUIRED_HINT);
    expect(page).not.toHaveTextContent(/passkey/i);
  });

  it.each([
    [
      "wallet-api's refusal of the confirmation",
      {
        code: 'TransactionConfirmationRequired',
        userMessage: 'Please confirm this payment with your passkey. Nothing was sent.',
      },
      PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
    ],
    [
      'a confirmation the gate did not give',
      { code: 'passkey-declined' },
      PASSKEY_ERROR_PASSWORD_CONFIRMATION_CANCELLED,
    ],
    ['a challenge that ran out', { code: 'passkey-challenge-expired' }, PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED],
  ])('says in the words of the password confirmation that %s failed, never the passkey', async (_name, error, text) => {
    const page = await confirmStep(emailSession, { kind: 'fail', error });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(SPARK_SEND_FAILED);
    expect(alert).toHaveTextContent(text);
    expect(page).not.toHaveTextContent(/passkey/i);
  });

  it('starts a payment wallet-api closed for want of a confirmation again without naming a passkey', async () => {
    const page = await confirmStep(emailSession, { kind: 'restart' });
    await settle();
    expect(screen.getByTestId('passkey-spark-send-passkey-restart')).toHaveTextContent(PASSWORD_RESTART);
    expect(page).not.toHaveTextContent(/passkey/i);
  });

  it('prepares a fixed amount without Continue and cancels it when the page is left, with a package that can cancel', async () => {
    mockCancelSend.current = jest.fn();
    window.__dfxHandbookSpark = gatedSession({ kind: 'hold' }) as unknown as NonNullable<Window['__dfxHandbookSpark']>;
    const scope = (page: JSX.Element | null) => (
      <PasskeySparkScope open={emailSession} config={SPARK_ON}>
        {page}
      </PasskeySparkScope>
    );
    const view = render(scope(<Page />));
    await settle();
    await act(async () => {
      await (mockStore.current as SparkWalletStore).checkDestination('code B');
    });
    await settle();
    expect(screen.getByTestId('passkey-spark-send-confirm')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-send-passkey-asked')).toHaveTextContent(PASSWORD_REQUIRED_HINT);
    expect(mockCancelSend.current).not.toHaveBeenCalled();
    view.rerender(scope(null));
    await settle();
    expect(mockCancelSend.current).toHaveBeenCalledTimes(1);
  });

  it('reuses the texts of the password prompt of the app, which are translated', () => {
    expect(PASSWORD_REQUIRED_HINT).toBe(PASSKEY_CONFIRM_PASSWORD_INTRO);
  });
});

describe('the same Lightning send of a passkey account', () => {
  it('names the passkey on the confirm step, while it is asked and when it starts again', async () => {
    await confirmStep(passkeySession, { kind: 'hold' });
    expect(screen.getByTestId('passkey-spark-send-passkey-asked')).toHaveTextContent(PASSKEY_REQUIRED_HINT);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    expect(screen.getByTestId('passkey-spark-send-verifying')).toHaveTextContent(PASSKEY_PROMPT);
  });

  it('says that the passkey was not confirmed', async () => {
    await confirmStep(passkeySession, { kind: 'fail', error: { code: 'passkey-declined' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent('The passkey was not confirmed. Nothing was sent.');
  });

  it('asks the passkey when the payment starts again', async () => {
    await confirmStep(passkeySession, { kind: 'restart' });
    await settle();
    expect(screen.getByTestId('passkey-spark-send-passkey-restart')).toHaveTextContent(PASSKEY_RESTART);
  });
});
