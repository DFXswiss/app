const mockGetConfig = jest.fn();
const mockReceiveAccount = jest.fn();
const mockPrepareCancel = jest.fn();
const mockSign = jest.fn();
const mockSubmit = jest.fn();
const mockRelease = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: () => ({ getConfig: mockGetConfig }),
}));
// The wallet client of the page: the account answer and the cancellation of @dfx.swiss/wallet's BitcoinSend.
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    bitcoinSend: () => ({
      receiveAccount: mockReceiveAccount,
      prepareCancel: mockPrepareCancel,
      sign: mockSign,
      submit: mockSubmit,
      cancel: mockRelease,
    }),
  }),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));

import { ApiException } from '@dfx.swiss/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  CANCEL_BACK_TO_WALLET_LABEL,
  CANCEL_CONFIRM,
  CANCEL_KEEP,
  CANCEL_NEW_FEE_LABEL,
  CANCEL_PAID_FEE_LABEL,
  CANCEL_PREPARING,
  CANCEL_REVIEW_TITLE,
  CANCEL_SENDING,
  CANCEL_SENT,
} from '../components/home/wallet/passkey-cancel-payment';
import {
  PASSKEY_ERROR_CANCEL_CONFIRMED,
  PASSKEY_ERROR_CANCEL_MISMATCH,
  WALLET_API_ERROR_TEXTS,
  WALLET_PACKAGE_ERROR_TEXTS,
} from '../components/home/wallet/passkey-error-text';
import { CANCEL_PAYMENT } from '../components/home/wallet/passkey-outgoing';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import PasskeyTxDetail, { CANCELLATION_TEXTS } from '../components/home/wallet/passkey-tx-detail';
import { FeatureFlags } from '../config/feature-flags';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

const TXID = 'a'.repeat(64);
const flags = FeatureFlags as { walletBitcoinCancel: boolean };
const initial = flags.walletBitcoinCancel;

function open(): void {
  setOpenPasskey({
    token: 'wallet-token',
    credentialId: 'cred',
    keys: { wipe: jest.fn() } as unknown as OpenPasskey['keys'],
    bitcoinNetwork: 'regtest',
  });
}

function payment(change: Record<string, unknown> = {}) {
  return {
    txid: TXID,
    prepareId: 'prep',
    status: 'broadcast',
    amount: 40_000,
    fee: 282,
    destination: 'bcrt1qdestination',
    createdAt: '2026-12-08T00:00:00.000Z',
    broadcastAt: '2026-12-08T00:00:01.000Z',
    confirmedAt: null,
    blockHeight: null,
    attempts: 1,
    reason: null,
    replacesTxid: null,
    cancellable: true,
    cancellation: null,
    ...change,
  };
}

// The account answer: the payment in the chain view (unconfirmed) and in wallet-api's outgoing list.
function account(row = payment()) {
  return {
    history: [
      { txid: TXID, confirmed: false, height: null, time: null, netAmount: -40_282, fee: 282, direction: 'outgoing' },
    ],
    historyComplete: true,
    outgoing: [row],
  };
}

const PREPARED = {
  blockchain: 'BitcoinRegtest',
  prepare: { prepareId: 'cancel-prep', refund: 99_608, fee: 392, originalFee: 282 },
  summary: {},
};

async function renderPage(startCancel = false) {
  const view = render(<PasskeyTxDetail txid={TXID} onBack={jest.fn()} startCancel={startCancel} />);
  await act(async () => undefined);
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  flags.walletBitcoinCancel = true;
  open();
  mockGetConfig.mockResolvedValue({ families: { bitcoin: true } });
  mockReceiveAccount.mockResolvedValue(account());
  mockPrepareCancel.mockResolvedValue(PREPARED);
  mockSign.mockReturnValue({ txid: 'b'.repeat(64), hex: '00' });
  mockSubmit.mockResolvedValue({ txid: 'b'.repeat(64), prepareId: 'cancel-prep', alreadySubmitted: false });
  mockRelease.mockResolvedValue(undefined);
});

afterAll(() => {
  flags.walletBitcoinCancel = initial;
});

describe('Cancel payment on the transaction page', () => {
  it('shows the new fee and the refund wallet-api prepared, then signs on the device and submits', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
    expect(screen.getByRole('heading', { name: CANCEL_REVIEW_TITLE })).toBeInTheDocument();
    expect(screen.getByText(CANCEL_PREPARING)).toHaveAttribute('role', 'status');
    await act(async () => undefined);
    expect(mockPrepareCancel).toHaveBeenCalledWith(TXID);
    const value = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;
    expect(value(CANCEL_BACK_TO_WALLET_LABEL)).toHaveTextContent('0.00099608 BTC');
    expect(value(CANCEL_NEW_FEE_LABEL)).toHaveTextContent('0.00000392 BTC');
    expect(value(CANCEL_PAID_FEE_LABEL)).toHaveTextContent('0.00000282 BTC');

    // wallet-api reports the replacement as pending after the submit; the page reloads its answer.
    mockReceiveAccount.mockResolvedValue(
      account(
        payment({
          cancellable: false,
          cancellation: { txid: 'b'.repeat(64), state: 'pending', fee: 392, refund: 99_608, reason: null },
        }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    expect(screen.getByText(CANCEL_SENDING)).toBeInTheDocument();
    await act(async () => undefined);
    await act(async () => undefined);
    expect(mockSign).toHaveBeenCalledWith(PREPARED);
    expect(mockSubmit).toHaveBeenCalledWith(PREPARED, { txid: 'b'.repeat(64), hex: '00' });
    expect(screen.getByText(CANCEL_SENT)).toBeInTheDocument();
    expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(CANCELLATION_TEXTS.pending);
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
  });

  it('releases the prepared cancellation when the user keeps the payment', async () => {
    await renderPage(true);
    await act(async () => undefined);
    // Opened from the home screen: the review starts by itself.
    fireEvent.click(screen.getByRole('button', { name: CANCEL_KEEP }));
    await act(async () => undefined);
    expect(mockRelease).toHaveBeenCalledWith('cancel-prep');
    expect(mockSign).not.toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-cancel-payment')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: CANCEL_PAYMENT })).toBeInTheDocument();
  });

  it('shows wallet-api’s refusal and the device’s own refusal in the words of the wallet', async () => {
    mockPrepareCancel.mockRejectedValueOnce(
      new ApiException(409, 'PaymentConfirmed', 'PaymentConfirmed', undefined, false, undefined, 'x'),
    );
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
    await act(async () => undefined);
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_CANCEL_CONFIRMED);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('passkey-cancel-payment')).not.toBeInTheDocument();

    mockSign.mockImplementationOnce(() => {
      throw Object.assign(new Error('mismatch'), { code: 'cancel-mismatch' });
    });
    fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
    await act(async () => undefined);
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await act(async () => undefined);
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_CANCEL_MISMATCH);
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('releases a cancellation that arrives after the review was closed', async () => {
    let resolve: (value: typeof PREPARED) => void = () => undefined;
    mockPrepareCancel.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    const view = await renderPage();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
    expect(screen.getByTestId('passkey-cancel-payment')).toBeInTheDocument();
    // Leaving the page while wallet-api prepares: nothing is signed, and the prepared cancellation is released.
    view.unmount();
    await act(async () => resolve(PREPARED));
    expect(mockRelease).toHaveBeenCalledWith('cancel-prep');
    expect(mockSign).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, unknown>]>([
    ['pending', { state: 'pending' }],
    ['cancelled', { state: 'cancelled' }],
    ['confirmedFirst', { state: 'confirmedFirst' }],
    ['failed', { state: 'failed' }],
  ])('shows wallet-api’s state %s of the cancellation', async (state, change) => {
    mockReceiveAccount.mockResolvedValue(
      account(
        payment({
          status: state === 'cancelled' ? 'replaced' : state === 'confirmedFirst' ? 'confirmed' : 'broadcast',
          cancellable: state === 'failed',
          cancellation: { txid: 'b'.repeat(64), fee: 392, refund: 99_608, reason: null, ...change },
        }),
      ),
    );
    await renderPage();
    expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(
      CANCELLATION_TEXTS[state as keyof typeof CANCELLATION_TEXTS].replace('{{amount}}', '0.00099608 BTC'),
    );
    expect(screen.queryAllByRole('button', { name: CANCEL_PAYMENT })).toHaveLength(state === 'failed' ? 1 : 0);
  });

  it('offers nothing with the switch off, also when opened from the home screen', async () => {
    flags.walletBitcoinCancel = false;
    await renderPage(true);
    await act(async () => undefined);
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-cancel-payment')).not.toBeInTheDocument();
    expect(mockPrepareCancel).not.toHaveBeenCalled();
  });

  it('opens no review from the home screen when wallet-api says the payment cannot be cancelled', async () => {
    mockReceiveAccount.mockResolvedValue(account(payment({ cancellable: false })));
    await renderPage(true);
    await act(async () => undefined);
    expect(screen.queryByTestId('passkey-cancel-payment')).not.toBeInTheDocument();
    expect(mockPrepareCancel).not.toHaveBeenCalled();
  });

  it('shows a cancelled payment that is no longer in the chain view as cancelled', async () => {
    mockReceiveAccount.mockResolvedValue({
      history: [],
      historyComplete: true,
      outgoing: [
        payment({
          status: 'replaced',
          cancellable: false,
          cancellation: { txid: 'b'.repeat(64), state: 'cancelled', fee: 392, refund: 99_608, reason: null },
        }),
      ],
    });
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Cancelled');
    expect(screen.getByText('Status', { selector: 'dt' }).nextElementSibling).toHaveTextContent('Cancelled');
  });
});

describe('the texts of Cancel payment', () => {
  it('has a text for every code of the cancellation', () => {
    for (const code of [
      'PaymentNotFound',
      'PaymentConfirmed',
      'PaymentNotBroadcast',
      'PaymentNotCancellable',
      'CancelPending',
      'PaymentHasDescendants',
      'CancelNotAffordable',
      'PaymentCancelled',
    ]) {
      expect(WALLET_API_ERROR_TEXTS[code]).toEqual(expect.any(String));
    }
    expect(WALLET_PACKAGE_ERROR_TEXTS['cancel-mismatch']).toBe(PASSKEY_ERROR_CANCEL_MISMATCH);
  });

  it('translates every text of Cancel payment into German, French and Italian', () => {
    const texts = [
      CANCEL_PAYMENT,
      CANCEL_REVIEW_TITLE,
      CANCEL_PREPARING,
      CANCEL_SENDING,
      CANCEL_SENT,
      CANCEL_CONFIRM,
      CANCEL_KEEP,
      CANCEL_BACK_TO_WALLET_LABEL,
      CANCEL_NEW_FEE_LABEL,
      CANCEL_PAID_FEE_LABEL,
      'Cancelled',
      'Cancelling…',
      ...Object.values(CANCELLATION_TEXTS),
      ...[
        'PaymentNotFound',
        'PaymentConfirmed',
        'PaymentNotBroadcast',
        'CancelPending',
        'PaymentHasDescendants',
        'CancelNotAffordable',
        'PaymentCancelled',
      ].map((code) => WALLET_API_ERROR_TEXTS[code] as string),
      PASSKEY_ERROR_CANCEL_MISMATCH,
    ];
    for (const translation of [de, fr, italian]) {
      const home = translation['screens/home'] as Record<string, string>;
      for (const text of texts) expect([text, home[text]]).toEqual([text, expect.any(String)]);
    }
    expect((de['screens/home'] as Record<string, string>)[CANCEL_PAYMENT]).toBe('Zahlung stornieren');
  });
});
