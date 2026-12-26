// The compliance transactions table: row cells and their fallbacks, the four expandable detail rows, the
// transaction detail (loading, error, cache), the action bar (PDFs, stop, resume, chargeback, recall) and the
// dialogs and modals it opens.

const mockGetTransactionByUid = jest.fn();
const mockStopTransaction = jest.fn();
const mockResumeTransaction = jest.fn();
const mockDownloadTransactionPdf = jest.fn();
const mockGenerateTransactionPdf = jest.fn();
const mockGenerateAccountInfoPdf = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  TransactionState: {
    FAILED: 'Failed',
    CHECK_PENDING: 'CheckPending',
    KYC_REQUIRED: 'KycRequired',
    LIMIT_EXCEEDED: 'LimitExceeded',
    UNASSIGNED: 'Unassigned',
    COMPLETED: 'Completed',
  },
  useTransaction: () => ({ getTransactionByUid: mockGetTransactionByUid }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledLoadingSpinner: () => <div>Loading</div>,
  SpinnerSize: { SM: 'sm' },
}));

jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    downloadTransactionPdf: mockDownloadTransactionPdf,
    stopTransaction: mockStopTransaction,
    resumeTransaction: mockResumeTransaction,
  }),
}));

jest.mock('src/util/compliance-helpers', () => ({
  statusBadge: (v: string) => <span>{`badge:${v}`}</span>,
  boolBadge: (v: boolean) => <span>{`bool:${v}`}</span>,
  formatDate: (v: string) => `date:${v}`,
  DetailRow: ({ label, value }: { label: string; value?: string | number | null }) =>
    value == null || value === '' ? null : (
      <tr>
        <td>{`${label}: ${value}`}</td>
      </tr>
    ),
  TransactionDetailRows: ({ tx }: { tx: { uid: string } }) => <div>{`detail-rows:${tx.uid}`}</div>,
}));

jest.mock('src/util/pdf/support-tx-pdf', () => ({ generateTransactionPdf: mockGenerateTransactionPdf }));
jest.mock('src/util/pdf/support-account-pdf', () => ({ generateAccountInfoPdf: mockGenerateAccountInfoPdf }));

jest.mock('src/components/confirm-dialog', () => ({
  ConfirmDialog: ({ isOpen, title, confirmLabel, isLoading, onConfirm, onCancel }: any) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        <button onClick={onCancel}>Cancel</button>
        <button onClick={onConfirm} disabled={isLoading}>{`${confirmLabel} confirm`}</button>
      </div>
    ) : null,
}));

jest.mock('src/components/compliance/chargeback-modal', () => ({
  ChargebackModal: ({ isOpen, transactionType, sourceType, onClose, onSuccess }: any) =>
    isOpen ? (
      <div>
        <span>{`chargeback-modal:${transactionType}:${sourceType}`}</span>
        <button onClick={onClose}>chargeback-close</button>
        <button onClick={onSuccess}>chargeback-success</button>
      </div>
    ) : null,
}));

jest.mock('src/components/compliance/recall-modal', () => ({
  RecallModal: ({ isOpen, bankTxId, onClose, onSuccess }: any) =>
    isOpen ? (
      <div>
        <span>{`recall-modal:${bankTxId}`}</span>
        <button onClick={onClose}>recall-close</button>
        <button onClick={onSuccess}>recall-success</button>
      </div>
    ) : null,
}));

jest.mock('src/components/compliance/recall-details-modal', () => ({
  RecallDetailsModal: ({ isOpen, recall, onClose }: any) =>
    isOpen ? (
      <div>
        <span>{`recall-details:${recall.id}`}</span>
        <button onClick={onClose}>recall-details-close</button>
      </div>
    ) : null,
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { TransactionsTable } from 'src/components/compliance/transactions-tab';
import type {
  BankDataInfo,
  BankTxInfo,
  CryptoInputInfo,
  TransactionInfo,
  UserDataDetail,
} from 'src/hooks/compliance.hook';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function txInfo(fields: Partial<TransactionInfo> & { id: number; uid: string }): TransactionInfo {
  return { sourceType: 'BankTx', created: '2026-08-01', isCompleted: false, ...fields } as unknown as TransactionInfo;
}

const userData = { id: 322190 } as unknown as UserDataDetail;

interface WrapperProps {
  rows: TransactionInfo[];
  bankTxs?: BankTxInfo[];
  cryptoInputs?: CryptoInputInfo[];
  bankDatas?: BankDataInfo[];
  onStatusChanged?: () => void;
  canPerformActions?: boolean;
  initialTxUid?: string;
}

function Wrapper({
  rows,
  bankTxs = [],
  cryptoInputs = [],
  bankDatas = [],
  onStatusChanged,
  canPerformActions,
  initialTxUid,
}: WrapperProps): JSX.Element {
  const [bankTxId, setBankTxId] = useState<number>();
  const [cryptoInputId, setCryptoInputId] = useState<number>();
  const [bankDataId, setBankDataId] = useState<number>();
  const [fiatOutputId, setFiatOutputId] = useState<number>();
  const [txUid, setTxUid] = useState<string | undefined>(initialTxUid);
  return (
    <TransactionsTable
      transactions={rows}
      bankTxs={bankTxs}
      cryptoInputs={cryptoInputs}
      bankDatas={bankDatas}
      userData={userData}
      userDataId={322190}
      expandedBankTxId={bankTxId}
      expandedCryptoInputId={cryptoInputId}
      expandedBankDataId={bankDataId}
      expandedFiatOutputId={fiatOutputId}
      expandedTxUid={txUid}
      {...(canPerformActions === undefined ? {} : { canPerformActions })}
      onExpandBankTx={setBankTxId}
      onExpandCryptoInput={setCryptoInputId}
      onExpandBankData={setBankDataId}
      onExpandFiatOutput={setFiatOutputId}
      onExpandTxUid={setTxUid}
      onStatusChanged={onStatusChanged}
    />
  );
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(element);
  });
}

async function openDetail(uid: string): Promise<void> {
  await click(screen.getByText(uid));
  await screen.findByText(`detail-rows:${uid}`);
}

function rowOf(uid: string): HTMLElement {
  return screen.getByText(uid).closest('tr') as HTMLElement;
}

let details: Record<string, { uid: string; state: string; chargebackAmount?: number }>;

beforeEach(() => {
  jest.clearAllMocks();
  details = {};
  mockGetTransactionByUid.mockImplementation((uid: string) =>
    Promise.resolve(details[uid] ?? { uid, state: 'Created' }),
  );
});

describe('TransactionsTable rows', () => {
  it('shows the empty state without a PDF button', () => {
    render(<Wrapper rows={[]} />);

    expect(screen.getByText('No transactions')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'PDF' })).not.toBeInTheDocument();
  });

  it('renders every cell with its value or fallback', () => {
    const rows = [
      txInfo({
        id: 1,
        uid: 'U1',
        type: 'BuyCrypto',
        inputAmount: 100,
        inputAsset: 'EUR',
        amountInChf: 90.5,
        amountInEur: 100,
        outputAmount: 0.001,
        outputAsset: 'BTC',
        amlCheck: 'Pass',
        chargebackDate: '2026-01-02',
        amlReason: 'ManualCheck',
        bankDataId: 7,
        fiatOutput: { id: 9 },
        isCompleted: true,
      }),
      txInfo({
        id: 2,
        uid: 'U2',
        type: '',
        inputAmount: 5,
        outputAsset: 'ETH',
        chargebackDate: '2026-01-03',
        bankDataId: 8,
      }),
      txInfo({ id: 30, uid: 'U3', outputAmount: 3 }),
    ];
    render(
      <Wrapper
        rows={rows}
        bankTxs={[{ id: 11, transactionId: 1 } as BankTxInfo, { id: 12 } as BankTxInfo]}
        cryptoInputs={[{ id: 21, transactionId: 1 } as CryptoInputInfo, { id: 22 } as CryptoInputInfo]}
        bankDatas={[{ id: 7 } as BankDataInfo]}
      />,
    );

    const full = within(rowOf('U1'));
    expect(full.getByText('BuyCrypto')).toBeInTheDocument();
    expect(full.getByText('100.00 EUR')).toBeInTheDocument();
    expect(full.getByText('90.50')).toBeInTheDocument();
    expect(full.getByText('100.00')).toBeInTheDocument();
    expect(full.getByText('0.001 BTC')).toBeInTheDocument();
    expect(full.getByText('badge:Pass')).toBeInTheDocument();
    expect(full.getByText('date:2026-01-02')).toBeInTheDocument();
    expect(full.getByText('ManualCheck')).toBeInTheDocument();
    for (const id of ['11', '7', '21', '9']) expect(full.getByRole('button', { name: id })).toBeInTheDocument();
    expect(full.getByText('Yes')).toBeInTheDocument();

    const sparse = within(rowOf('U2'));
    expect(sparse.getByText('5.00')).toBeInTheDocument();
    expect(sparse.getByText('ETH')).toBeInTheDocument();
    expect(sparse.getByText('date:2026-01-03')).toBeInTheDocument();
    // a bank data id without its record is shown as text
    expect(sparse.getByText('8')).toBeInTheDocument();
    expect(sparse.queryByRole('button')).not.toBeInTheDocument();
    expect(sparse.getByText('No')).toBeInTheDocument();

    const bare = within(rowOf('U3'));
    expect(bare.getAllByText('-').length).toBeGreaterThanOrEqual(10);
    expect(bare.queryByText('3')).not.toBeInTheDocument();
  });

  it('expands and collapses the bank tx, bank data, crypto input and fiat output rows', async () => {
    const rows = [
      txInfo({
        id: 1,
        uid: 'U1',
        bankDataId: 7,
        fiatOutput: {
          id: 9,
          amount: 50,
          currency: 'CHF',
          valutaDate: '2026-02-01',
          name: 'Fiat Name',
          address: 'Street',
          houseNumber: '1',
          zip: '8000',
          city: 'Zurich',
          country: 'CH',
          iban: 'CH00',
          bic: 'BIC1',
          bank: { id: 4, name: 'Bank', iban: 'CH11' },
          bankTxId: 44,
          originEntityId: 55,
          isReadyDate: '2026-02-02',
          isTransmittedDate: '2026-02-03',
          isConfirmedDate: '2026-02-04',
          isApprovedDate: '2026-02-05',
          outputDate: '2026-02-06',
          isComplete: false,
          type: 'BuyFiat',
        } as any,
      }),
      txInfo({ id: 2, uid: 'U2', fiatOutput: { id: 10, amount: 7 } as any }),
      txInfo({ id: 3, uid: 'U3', fiatOutput: { id: 13, type: 'BuyFiat' } as any }),
    ];
    render(
      <Wrapper
        rows={rows}
        bankTxs={[
          {
            id: 11,
            transactionId: 1,
            accountServiceRef: 'REF-1',
            name: 'Sender',
            iban: 'CH22',
            remittanceInfo: 'Info',
          } as BankTxInfo,
        ]}
        cryptoInputs={[
          {
            id: 21,
            transactionId: 1,
            inTxId: '0xin',
            assetName: 'BTC',
            blockchain: 'Bitcoin',
            amount: 1,
          } as CryptoInputInfo,
          { id: 23, transactionId: 2, inTxId: '0xin2', blockchain: 'Ethereum', amount: 2 } as CryptoInputInfo,
        ]}
        bankDatas={[
          {
            id: 7,
            iban: 'CH33',
            name: 'Owner',
            status: 'Completed',
            approved: true,
            manualApproved: false,
            active: true,
            created: '2026-01-01',
          } as BankDataInfo,
        ]}
      />,
    );

    await click(screen.getByRole('button', { name: '11' }));
    expect(screen.getByText('Account Service Ref: REF-1')).toBeInTheDocument();
    await click(screen.getByRole('button', { name: '11' }));
    expect(screen.queryByText('Account Service Ref: REF-1')).not.toBeInTheDocument();

    await click(screen.getByRole('button', { name: '7' }));
    expect(screen.getByText('badge:Completed')).toBeInTheDocument();
    expect(screen.getAllByText('bool:true')).toHaveLength(2);
    expect(screen.getByText('bool:false')).toBeInTheDocument();
    expect(screen.getByText('Created: date:2026-01-01')).toBeInTheDocument();
    await click(screen.getByRole('button', { name: '7' }));
    expect(screen.queryByText('badge:Completed')).not.toBeInTheDocument();

    await click(screen.getByRole('button', { name: '21' }));
    expect(screen.getByText('Asset: BTC (Bitcoin)')).toBeInTheDocument();
    await click(screen.getByRole('button', { name: '23' }));
    expect(screen.getByText('Asset: Ethereum')).toBeInTheDocument();
    await click(screen.getByRole('button', { name: '23' }));
    expect(screen.queryByText('Asset: Ethereum')).not.toBeInTheDocument();

    await click(screen.getByRole('button', { name: '9' }));
    for (const text of [
      'Amount (buyFiat possibly batched): 50 CHF',
      'Valuta Date: date:2026-02-01',
      'Address: Street 1',
      'ZIP / City: 8000 Zurich',
      'Bank ID: 4',
      'Ready Date: date:2026-02-02',
      'Transmitted Date: date:2026-02-03',
      'Confirmed Date: date:2026-02-04',
      'Approved Date: date:2026-02-05',
      'Output Date: date:2026-02-06',
      'Completed: false',
    ])
      expect(screen.getByText(text)).toBeInTheDocument();
    await click(screen.getByRole('button', { name: '10' }));
    expect(screen.getByText('Amount (buyFiat possibly batched): 7')).toBeInTheDocument();
    expect(screen.queryByText(/^Valuta Date/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Address/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Completed:/)).not.toBeInTheDocument();
    await click(screen.getByRole('button', { name: '10' }));
    expect(screen.queryByText(/^Amount \(buyFiat/)).not.toBeInTheDocument();
    // a fiat output without amount shows no amount row
    await click(screen.getByRole('button', { name: '13' }));
    expect(screen.getByText('Type: BuyFiat')).toBeInTheDocument();
    expect(screen.queryByText(/^Amount \(buyFiat/)).not.toBeInTheDocument();
  });
});

describe('TransactionsTable transaction detail', () => {
  it('shows the spinner, then the detail, collapses it and reopens it from the cache', async () => {
    const load = createDeferred<{ uid: string; state: string }>();
    mockGetTransactionByUid.mockReturnValueOnce(load.promise);
    render(<Wrapper rows={[txInfo({ id: 1, uid: 'U1', type: 'Swap' })]} />);

    await click(screen.getByText('U1'));
    expect(screen.getByText('Loading')).toBeInTheDocument();
    await act(async () => load.resolve({ uid: 'U1', state: 'Completed' }));
    expect(screen.getByText('detail-rows:U1')).toBeInTheDocument();
    // a completed swap without bank tx has no action at all
    expect(screen.queryByText('Transaction PDF (DE)')).not.toBeInTheDocument();

    await click(screen.getByText('U1'));
    expect(screen.queryByText('detail-rows:U1')).not.toBeInTheDocument();
    await click(screen.getByText('U1'));
    expect(screen.getByText('detail-rows:U1')).toBeInTheDocument();
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an error', new Error('Detail failed'), 'Detail failed'],
    ['a value that is no error', 'boom', 'Failed to load transaction details'],
  ])('shows the load failure for %s', async (_case, failure, message) => {
    mockGetTransactionByUid.mockRejectedValueOnce(failure);
    render(<Wrapper rows={[txInfo({ id: 1, uid: 'U1' })]} />);

    await click(screen.getByText('U1'));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('shows an empty detail row before any load', () => {
    render(<Wrapper rows={[txInfo({ id: 1, uid: 'U1' })]} initialTxUid="U1" />);

    expect(screen.queryByText('Loading')).not.toBeInTheDocument();
    expect(screen.queryByText('detail-rows:U1')).not.toBeInTheDocument();
    expect(rowOf('U1').nextElementSibling?.textContent).toBe('');
  });
});

describe('TransactionsTable PDFs', () => {
  it('generates the onramp transaction and account PDFs with the bank tx, crypto input and bank data', async () => {
    const tx = txInfo({ id: 1, uid: 'U1', type: 'BuyCrypto', bankDataId: 7 });
    const bankTx = { id: 11, transactionId: 1 } as BankTxInfo;
    const cryptoInput = { id: 21, transactionId: 1 } as CryptoInputInfo;
    const bankData = { id: 7 } as BankDataInfo;
    details.U1 = { uid: 'U1', state: 'Completed' };
    render(<Wrapper rows={[tx]} bankTxs={[bankTx]} cryptoInputs={[cryptoInput]} bankDatas={[bankData]} />);
    await openDetail('U1');

    await click(screen.getByText('Transaction PDF (DE)'));
    await click(screen.getByText('Transaction PDF (EN)'));
    await click(screen.getByText('Account PDF (DE)'));
    await click(screen.getByText('Account PDF (EN)'));

    await waitFor(() => expect(mockGenerateAccountInfoPdf).toHaveBeenCalledTimes(2));
    expect(mockGenerateTransactionPdf).toHaveBeenCalledWith({
      transaction: tx,
      bankTx,
      cryptoInput,
      userData,
      ramp: 'onramp',
      lang: 'de',
    });
    expect(mockGenerateTransactionPdf).toHaveBeenCalledWith({
      transaction: tx,
      bankTx,
      cryptoInput,
      userData,
      ramp: 'onramp',
      lang: 'en',
    });
    expect(mockGenerateAccountInfoPdf).toHaveBeenCalledWith({
      userData,
      transaction: tx,
      bankTx,
      bankData,
      lang: 'de',
    });
    expect(mockGenerateAccountInfoPdf).toHaveBeenCalledWith({
      userData,
      transaction: tx,
      bankTx,
      bankData,
      lang: 'en',
    });
  });

  it('generates the offramp PDFs without bank data', async () => {
    const tx = txInfo({ id: 2, uid: 'U2', type: 'BuyFiat', isCompleted: true });
    details.U2 = { uid: 'U2', state: 'Completed' };
    render(<Wrapper rows={[tx]} />);
    await openDetail('U2');

    await click(screen.getByText('Transaction PDF (DE)'));
    await click(screen.getByText('Account PDF (DE)'));

    await waitFor(() => expect(mockGenerateAccountInfoPdf).toHaveBeenCalledTimes(1));
    expect(mockGenerateTransactionPdf).toHaveBeenCalledWith(
      expect.objectContaining({ ramp: 'offramp', lang: 'de', bankTx: undefined }),
    );
    expect(mockGenerateAccountInfoPdf).toHaveBeenCalledWith(
      expect.objectContaining({ bankData: undefined, lang: 'de' }),
    );
    // a completed sale offers no stop
    expect(screen.queryByText('Stop')).not.toBeInTheDocument();
  });

  it('downloads the account PDF and shows the progress', async () => {
    const download = createDeferred<void>();
    mockDownloadTransactionPdf.mockReturnValueOnce(download.promise);
    render(<Wrapper rows={[txInfo({ id: 1, uid: 'U1' })]} />);

    await click(screen.getByRole('button', { name: 'PDF' }));
    expect(screen.getByRole('button', { name: 'Downloading...' })).toBeDisabled();
    await act(async () => download.resolve());

    expect(mockDownloadTransactionPdf).toHaveBeenCalledWith(322190);
    expect(screen.getByRole('button', { name: 'PDF' })).toBeEnabled();
  });

  it.each([
    ['an error', new Error('No PDF'), 'No PDF'],
    ['a value that is no error', 'boom', 'PDF download failed'],
  ])('shows a failed download for %s', async (_case, failure, message) => {
    mockDownloadTransactionPdf.mockRejectedValueOnce(failure);
    render(<Wrapper rows={[txInfo({ id: 1, uid: 'U1' })]} />);

    await click(screen.getByRole('button', { name: 'PDF' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});

describe('TransactionsTable actions', () => {
  const buy = txInfo({ id: 1, uid: 'U1', type: 'BuyCrypto' });
  const otherBuy = txInfo({ id: 2, uid: 'U2', type: 'BuyCrypto' });

  it('hides stop, chargeback and recall without action rights but keeps the PDFs', async () => {
    details.U1 = { uid: 'U1', state: 'Failed' };
    render(<Wrapper rows={[buy]} bankTxs={[{ id: 11, transactionId: 1 } as BankTxInfo]} canPerformActions={false} />);
    await openDetail('U1');

    expect(screen.getByText('Transaction PDF (DE)')).toBeInTheDocument();
    for (const name of ['Stop', 'Chargeback', 'Recall'])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('shows a stopped transaction as stopped and offers no chargeback after one', async () => {
    details.U1 = { uid: 'U1', state: 'Stopped', chargebackAmount: 5 };
    render(<Wrapper rows={[buy]} />);
    await openDetail('U1');

    expect(screen.getByRole('button', { name: 'Stopped' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Resume' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Chargeback' })).not.toBeInTheDocument();
  });

  it('stops a transaction, shows the progress and refreshes the detail', async () => {
    const onStatusChanged = jest.fn();
    const stop = createDeferred<void>();
    mockStopTransaction.mockReturnValueOnce(stop.promise);
    render(<Wrapper rows={[buy]} onStatusChanged={onStatusChanged} />);
    await openDetail('U1');

    await click(screen.getByRole('button', { name: 'Stop' }));
    await click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Stop' }));
    await click(screen.getByRole('button', { name: 'Stop confirm' }));
    expect(screen.getByRole('button', { name: 'Stopping...' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Stop confirm' })).toBeDisabled();
    details.U1 = { uid: 'U1', state: 'Stopped' };
    await act(async () => stop.resolve());

    expect(mockStopTransaction).toHaveBeenCalledWith(1);
    expect(onStatusChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Stopped' })).toBeDisabled();
  });

  it.each([
    ['an error', new Error('Cannot stop'), 'Cannot stop'],
    ['a value that is no error', 'boom', 'Stop failed'],
  ])('keeps the stop dialog open on a failure with %s', async (_case, failure, message) => {
    mockStopTransaction.mockRejectedValueOnce(failure);
    render(<Wrapper rows={[buy]} />);
    await openDetail('U1');

    await click(screen.getByRole('button', { name: 'Stop' }));
    await click(screen.getByRole('button', { name: 'Stop confirm' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Transaktion stoppen' })).toBeInTheDocument();
  });

  it.each([
    ['an error', new Error('Refresh failed'), 'Refresh failed'],
    ['a value that is no error', 'boom', 'Failed to refresh transaction details'],
  ])('shows the refresh failure after a stop for %s', async (_case, failure, message) => {
    mockStopTransaction.mockResolvedValueOnce(undefined);
    render(<Wrapper rows={[buy]} />);
    await openDetail('U1');
    mockGetTransactionByUid.mockRejectedValueOnce(failure);

    await click(screen.getByRole('button', { name: 'Stop' }));
    await click(screen.getByRole('button', { name: 'Stop confirm' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText('detail-rows:U1')).not.toBeInTheDocument();
  });

  it('stops without a refresh when the transaction left the list meanwhile', async () => {
    mockStopTransaction.mockResolvedValueOnce(undefined);
    const { rerender } = render(<Wrapper rows={[buy]} />);
    await openDetail('U1');
    await click(screen.getByRole('button', { name: 'Stop' }));

    rerender(<Wrapper rows={[]} />);
    await click(screen.getByRole('button', { name: 'Stop confirm' }));

    expect(mockStopTransaction).toHaveBeenCalledWith(1);
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the progress of a second stop when the first one ends', async () => {
    const stopA = createDeferred<void>();
    const stopB = createDeferred<void>();
    mockStopTransaction.mockReturnValueOnce(stopA.promise).mockReturnValueOnce(stopB.promise);
    render(<Wrapper rows={[buy, otherBuy]} />);
    await openDetail('U1');
    await click(screen.getByRole('button', { name: 'Stop' }));
    await click(screen.getByRole('button', { name: 'Stop confirm' }));

    await openDetail('U2');
    await click(screen.getByRole('button', { name: 'Stop' }));
    await click(screen.getByRole('button', { name: 'Stop confirm' }));
    expect(screen.getByRole('button', { name: 'Stopping...' })).toBeDisabled();

    await act(async () => stopA.resolve());
    expect(screen.getByRole('button', { name: 'Stopping...' })).toBeDisabled();

    await act(async () => stopB.resolve());
    expect(await screen.findByRole('button', { name: 'Stop' })).toBeEnabled();
  });

  it('resumes a stopped transaction, shows the progress and refreshes the detail', async () => {
    const resume = createDeferred<void>();
    mockResumeTransaction.mockReturnValueOnce(resume.promise);
    details.U1 = { uid: 'U1', state: 'Stopped' };
    render(<Wrapper rows={[buy]} />);
    await openDetail('U1');

    await click(screen.getByRole('button', { name: 'Resume' }));
    await click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Resume' }));
    await click(screen.getByRole('button', { name: 'Resume confirm' }));
    expect(screen.getByRole('button', { name: 'Resuming...' })).toBeDisabled();
    details.U1 = { uid: 'U1', state: 'Created' };
    await act(async () => resume.resolve());

    expect(mockResumeTransaction).toHaveBeenCalledWith(1);
    expect(await screen.findByRole('button', { name: 'Stop' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument();
  });

  it.each([
    ['an error', new Error('Cannot resume'), 'Cannot resume'],
    ['a value that is no error', 'boom', 'Resume failed'],
  ])('keeps the resume dialog open on a failure with %s', async (_case, failure, message) => {
    mockResumeTransaction.mockRejectedValueOnce(failure);
    details.U1 = { uid: 'U1', state: 'Stopped' };
    render(<Wrapper rows={[buy]} />);
    await openDetail('U1');

    await click(screen.getByRole('button', { name: 'Resume' }));
    await click(screen.getByRole('button', { name: 'Resume confirm' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Transaktion fortsetzen' })).toBeInTheDocument();
  });

  it('resumes without a refresh when the transaction left the list meanwhile', async () => {
    mockResumeTransaction.mockResolvedValueOnce(undefined);
    details.U1 = { uid: 'U1', state: 'Stopped' };
    const { rerender } = render(<Wrapper rows={[buy]} />);
    await openDetail('U1');
    await click(screen.getByRole('button', { name: 'Resume' }));

    rerender(<Wrapper rows={[]} />);
    await click(screen.getByRole('button', { name: 'Resume confirm' }));

    expect(mockResumeTransaction).toHaveBeenCalledWith(1);
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
  });

  it('keeps the progress of a second resume when the first one ends', async () => {
    const resumeA = createDeferred<void>();
    const resumeB = createDeferred<void>();
    mockResumeTransaction.mockReturnValueOnce(resumeA.promise).mockReturnValueOnce(resumeB.promise);
    details.U1 = { uid: 'U1', state: 'Stopped' };
    details.U2 = { uid: 'U2', state: 'Stopped' };
    render(<Wrapper rows={[buy, otherBuy]} />);
    await openDetail('U1');
    await click(screen.getByRole('button', { name: 'Resume' }));
    await click(screen.getByRole('button', { name: 'Resume confirm' }));

    await openDetail('U2');
    await click(screen.getByRole('button', { name: 'Resume' }));
    await click(screen.getByRole('button', { name: 'Resume confirm' }));
    expect(screen.getByRole('button', { name: 'Resuming...' })).toBeDisabled();

    await act(async () => resumeA.resolve());
    expect(screen.getByRole('button', { name: 'Resuming...' })).toBeDisabled();

    await act(async () => resumeB.resolve());
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeEnabled();
  });

  it('confirms nothing for a transaction with the id 0', async () => {
    const zero = txInfo({ id: 0, uid: 'U0', type: 'BuyCrypto' });
    details.U0 = { uid: 'U0', state: 'Stopped' };
    render(<Wrapper rows={[zero]} />);
    await openDetail('U0');

    await click(screen.getByRole('button', { name: 'Resume' }));
    await click(screen.getByRole('button', { name: 'Resume confirm' }));

    expect(mockResumeTransaction).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Transaktion fortsetzen' })).toBeInTheDocument();
  });

  it('stops nothing for a transaction with the id 0', async () => {
    const zero = txInfo({ id: 0, uid: 'U0', type: 'BuyCrypto' });
    render(<Wrapper rows={[zero]} />);
    await openDetail('U0');

    await click(screen.getByRole('button', { name: 'Stop' }));
    await click(screen.getByRole('button', { name: 'Stop confirm' }));

    expect(mockStopTransaction).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Transaktion stoppen' })).toBeInTheDocument();
  });

  it('opens the chargeback, closes it and refreshes the detail after a chargeback', async () => {
    const onStatusChanged = jest.fn();
    details.U1 = { uid: 'U1', state: 'Failed' };
    render(<Wrapper rows={[buy]} onStatusChanged={onStatusChanged} />);
    await openDetail('U1');

    await click(screen.getByRole('button', { name: 'Chargeback' }));
    expect(screen.getByText('chargeback-modal:BuyCrypto:BankTx')).toBeInTheDocument();
    await click(screen.getByRole('button', { name: 'chargeback-close' }));
    expect(screen.queryByText(/^chargeback-modal/)).not.toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Chargeback' }));
    details.U1 = { uid: 'U1', state: 'Failed', chargebackAmount: 10 };
    await click(screen.getByRole('button', { name: 'chargeback-success' }));

    expect(onStatusChanged).toHaveBeenCalledTimes(1);
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Chargeback' })).not.toBeInTheDocument());
  });

  it('refreshes nothing after a chargeback of the id 0 or of a transaction that left the list', async () => {
    const zero = txInfo({ id: 0, uid: 'U0', type: 'BuyFiat' });
    details.U0 = { uid: 'U0', state: 'Failed' };
    details.U1 = { uid: 'U1', state: 'Failed' };
    const { rerender } = render(<Wrapper rows={[zero, buy]} />);
    await openDetail('U0');
    await click(screen.getByRole('button', { name: 'Chargeback' }));
    await click(screen.getByRole('button', { name: 'chargeback-success' }));

    await openDetail('U1');
    await click(screen.getByRole('button', { name: 'Chargeback' }));
    rerender(<Wrapper rows={[zero]} />);
    expect(screen.getByText('chargeback-modal:undefined:undefined')).toBeInTheDocument();
    await click(screen.getByRole('button', { name: 'chargeback-success' }));

    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/^chargeback-modal/)).not.toBeInTheDocument();
  });

  it('opens a new recall and the details of an existing one', async () => {
    const withRecall = txInfo({ id: 2, uid: 'U2', type: 'BuyCrypto', isCompleted: true });
    details.U1 = { uid: 'U1', state: 'Completed' };
    details.U2 = { uid: 'U2', state: 'Completed' };
    render(
      <Wrapper
        rows={[buy, withRecall]}
        bankTxs={[
          { id: 11, transactionId: 1 } as BankTxInfo,
          { id: 12, transactionId: 2, recall: { id: 5 } } as BankTxInfo,
        ]}
      />,
    );
    await openDetail('U1');

    await click(screen.getByRole('button', { name: 'Recall' }));
    expect(screen.getByText('recall-modal:11')).toBeInTheDocument();
    await click(screen.getByRole('button', { name: 'recall-close' }));
    await click(screen.getByRole('button', { name: 'Recall' }));
    await click(screen.getByRole('button', { name: 'recall-success' }));
    expect(screen.queryByText(/^recall-modal/)).not.toBeInTheDocument();

    await openDetail('U2');
    expect(screen.queryByRole('button', { name: 'Recall' })).not.toBeInTheDocument();
    await click(screen.getByRole('button', { name: 'Recall #5' }));
    expect(screen.getByText('recall-details:5')).toBeInTheDocument();
    await click(screen.getByRole('button', { name: 'recall-details-close' }));
    expect(screen.queryByText(/^recall-details/)).not.toBeInTheDocument();
  });
});
