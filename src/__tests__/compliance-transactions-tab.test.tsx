// Component test of the compliance transactions tab: rows, expanded details, PDFs and the actions
// that are not covered by compliance-transaction-action-refresh / -route-change.

const mockGetTransactionByUid = jest.fn();
const mockStopTransaction = jest.fn();
const mockResumeTransaction = jest.fn();
const mockDownloadTransactionPdf = jest.fn();
const mockGenerateTransactionPdf = jest.fn();
const mockGenerateAccountInfoPdf = jest.fn();
const mockRootRef: { current: HTMLElement | null } = { current: null };

jest.mock('@dfx.swiss/react', () => ({
  TransactionState: {
    FAILED: 'Failed',
    CHECK_PENDING: 'CheckPending',
    KYC_REQUIRED: 'KycRequired',
    LIMIT_EXCEEDED: 'LimitExceeded',
    UNASSIGNED: 'Unassigned',
    COMPLETED: 'Completed',
  },
  useTransaction: () => ({
    getTransactionByUid: mockGetTransactionByUid,
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledButton: ({ label, onClick, disabled, isLoading }: any) => (
    <button type="button" onClick={onClick} disabled={disabled || isLoading}>
      {label}
    </button>
  ),
  StyledLoadingSpinner: () => <div>Loading details</div>,
  SpinnerSize: { SM: 'sm' },
  StyledButtonWidth: { FULL: 'full' },
  StyledButtonColor: { STURDY_WHITE: 'white', BLUE: 'blue', RED: 'red' },
}));

jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    downloadTransactionPdf: mockDownloadTransactionPdf,
    stopTransaction: mockStopTransaction,
    resumeTransaction: mockResumeTransaction,
    changeBuyCryptoRoute: jest.fn(),
  }),
}));

jest.mock('src/util/compliance-helpers', () => ({
  statusBadge: (v: unknown) => `badge:${String(v)}`,
  boolBadge: (v: unknown) => `bool:${String(v)}`,
  formatDate: (v: string) => `date:${v}`,
  DetailRow: ({ label, value }: { label: string; value?: unknown }) => (
    <tr>
      <td>{`${label}=${value ?? ''}`}</td>
    </tr>
  ),
  TransactionDetailRows: () => <div>detail rows</div>,
}));

jest.mock('src/util/pdf/support-tx-pdf', () => ({
  generateTransactionPdf: (...args: unknown[]) => mockGenerateTransactionPdf(...args),
}));

jest.mock('src/util/pdf/support-account-pdf', () => ({
  generateAccountInfoPdf: (...args: unknown[]) => mockGenerateAccountInfoPdf(...args),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_key: string, value: string) => value,
  }),
}));

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({
    rootRef: mockRootRef,
    modalRootRef: { current: null },
  }),
}));

jest.mock('src/components/compliance/chargeback-modal', () => ({
  ChargebackModal: ({ isOpen, transactionId, transactionType, sourceType, onClose, onSuccess }: any) =>
    isOpen ? (
      <div>
        <span>{`chargeback modal ${transactionId} ${transactionType} ${sourceType}`}</span>
        <button type="button" onClick={onClose}>
          close chargeback
        </button>
        <button type="button" onClick={onSuccess}>
          chargeback done
        </button>
      </div>
    ) : null,
}));

jest.mock('src/components/compliance/recall-modal', () => ({
  RecallModal: ({ isOpen, bankTxId, onClose, onSuccess }: any) =>
    isOpen ? (
      <div>
        <span>{`recall modal ${bankTxId}`}</span>
        <button type="button" onClick={onClose}>
          close recall
        </button>
        <button type="button" onClick={onSuccess}>
          recall done
        </button>
      </div>
    ) : null,
}));

jest.mock('src/components/compliance/recall-details-modal', () => ({
  RecallDetailsModal: ({ isOpen, recall, onClose }: any) =>
    isOpen ? (
      <div>
        <span>{`recall details ${recall.id}`}</span>
        <button type="button" onClick={onClose}>
          close recall details
        </button>
      </div>
    ) : null,
}));

import type { Transaction } from '@dfx.swiss/react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { TransactionsTable } from 'src/components/compliance/transactions-tab';
import type {
  BankDataInfo,
  BankTxInfo,
  CryptoInputInfo,
  TransactionInfo,
  UserDataDetail,
} from 'src/hooks/compliance.hook';

const userData = { id: 1 } as unknown as UserDataDetail;

function tx(overrides: Partial<TransactionInfo> = {}): TransactionInfo {
  return {
    id: 100,
    uid: 'T-TAB-100',
    type: 'BuyCrypto',
    sourceType: 'BankTx',
    isCompleted: false,
    created: '2026-08-01T10:00:00Z',
    ...overrides,
  };
}

interface TableProps {
  transactions: TransactionInfo[];
  bankTxs?: BankTxInfo[];
  cryptoInputs?: CryptoInputInfo[];
  bankDatas?: BankDataInfo[];
  canPerformActions?: boolean;
  onStatusChanged?: () => void;
  initialExpandedTxUid?: string;
}

const onExpandBankTx = jest.fn();
const onExpandCryptoInput = jest.fn();
const onExpandBankData = jest.fn();
const onExpandFiatOutput = jest.fn();

let expanded: {
  bankTx?: number;
  cryptoInput?: number;
  bankData?: number;
  fiatOutput?: number;
} = {};

function renderTable({
  transactions,
  bankTxs = [],
  cryptoInputs = [],
  bankDatas = [],
  canPerformActions = true,
  onStatusChanged,
  initialExpandedTxUid,
}: TableProps) {
  let dropRows: () => void = () => undefined;
  let withdrawActions: () => void = () => undefined;

  function Wrapper() {
    const [expandedTxUid, setExpandedTxUid] = useState<string | undefined>(initialExpandedTxUid);
    const [rows, setRows] = useState(transactions);
    const [isPermitted, setIsPermitted] = useState(canPerformActions);
    dropRows = () => setRows([]);
    withdrawActions = () => setIsPermitted(false);
    return (
      <TransactionsTable
        transactions={rows}
        bankTxs={bankTxs as BankTxInfo[]}
        cryptoInputs={cryptoInputs as CryptoInputInfo[]}
        bankDatas={bankDatas as BankDataInfo[]}
        userData={userData}
        userDataId={1}
        expandedBankTxId={expanded.bankTx}
        expandedCryptoInputId={expanded.cryptoInput}
        expandedBankDataId={expanded.bankData}
        expandedFiatOutputId={expanded.fiatOutput}
        expandedTxUid={expandedTxUid}
        canPerformActions={isPermitted}
        onExpandBankTx={onExpandBankTx}
        onExpandCryptoInput={onExpandCryptoInput}
        onExpandBankData={onExpandBankData}
        onExpandFiatOutput={onExpandFiatOutput}
        onExpandTxUid={setExpandedTxUid}
        onStatusChanged={onStatusChanged}
      />
    );
  }

  const result = render(<Wrapper />);
  return { ...result, dropRows: () => act(() => dropRows()), withdrawActions: () => act(() => withdrawActions()) };
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    userEvent.click(element);
  });
}

function detail(state: string, extra: Record<string, unknown> = {}): Transaction {
  return { state, ...extra } as unknown as Transaction;
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  mockRootRef.current = document.body;
  jest.clearAllMocks();
  expanded = {};
  mockGetTransactionByUid.mockResolvedValue(detail('Processing'));
});

// The white panel of an open confirm dialog, found by its title.
function dialogPanel(title: string): HTMLElement {
  const panel = screen.getByRole('heading', { name: title }).parentElement;
  if (!panel) throw new Error(`no dialog panel for ${title}`);
  return panel;
}

describe('TransactionsTable rows', () => {
  it('shows an empty table without the PDF download', () => {
    renderTable({ transactions: [] });

    expect(screen.getByText('No transactions')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'PDF' })).not.toBeInTheDocument();
  });

  it('renders every column with values and with fallbacks', () => {
    const full = tx({
      id: 1,
      uid: 'T-FULL',
      inputAmount: 12.5,
      inputAsset: 'CHF',
      amountInChf: 12.5,
      amountInEur: 13,
      outputAmount: 0.001,
      outputAsset: 'BTC',
      amlCheck: 'Pass',
      chargebackDate: '2026-08-02',
      amlReason: 'MonthlyLimit',
      isCompleted: true,
    });
    const sparse = tx({ id: 2, uid: 'T-SPARSE', type: undefined, inputAmount: 3 });
    const assetOnly = tx({ id: 3, uid: 'T-ASSET', outputAsset: 'ETH', chargebackDate: '2026-08-03' });
    const amountOnly = tx({ id: 4, uid: 'T-AMOUNT', outputAmount: 5, bankDataId: 77 });

    renderTable({ transactions: [full, sparse, assetOnly, amountOnly] });

    const fullRow = screen.getByText('T-FULL').closest('tr') as HTMLElement;
    expect(fullRow).toHaveTextContent('12.50 CHF');
    expect(fullRow).toHaveTextContent('13.00');
    expect(fullRow).toHaveTextContent('0.001 BTC');
    expect(fullRow).toHaveTextContent('badge:Pass');
    expect(fullRow).toHaveTextContent('date:2026-08-02MonthlyLimit');
    expect(fullRow).toHaveTextContent('Yes');
    // Theme colours: Tailwind's default palette is replaced in tailwind.config.js, so green-500 etc. render nothing.
    expect(screen.getByText('Yes')).toHaveClass('text-dfxGreen-100');
    for (const no of screen.getAllByText('No')) expect(no).toHaveClass('text-dfxYellow-500');

    const sparseRow = screen.getByText('T-SPARSE').closest('tr') as HTMLElement;
    expect(sparseRow.children[2]).toHaveTextContent('-');
    expect(sparseRow.children[4]).toHaveTextContent('3.00');
    expect(sparseRow.children[5]).toHaveTextContent('-');
    expect(sparseRow.children[6]).toHaveTextContent('-');
    expect(sparseRow.children[7]).toHaveTextContent('-');
    expect(sparseRow.children[8]).toHaveTextContent('-');
    expect(sparseRow.children[9]).toHaveTextContent('-');
    expect(sparseRow.children[11]).toHaveTextContent('-');
    expect(sparseRow).toHaveTextContent('No');

    const assetRow = screen.getByText('T-ASSET').closest('tr') as HTMLElement;
    expect(assetRow.children[4]).toHaveTextContent('-');
    expect(assetRow.children[7]).toHaveTextContent('ETH');
    expect(assetRow.children[9]).toHaveTextContent('date:2026-08-03');

    const amountRow = screen.getByText('T-AMOUNT').closest('tr') as HTMLElement;
    expect(amountRow.children[7]).toHaveTextContent('-');
    expect(amountRow.children[11]).toHaveTextContent('77');
  });

  it('opens and closes the linked bank tx, bank data, crypto input and fiat output rows', async () => {
    const bankTx: BankTxInfo = {
      id: 11,
      transactionId: 1,
      accountServiceRef: 'REF-1',
      amount: 10,
      currency: 'CHF',
      type: 'BuyCrypto',
      iban: 'CH00TEST',
    };
    const strayBankTx: BankTxInfo = { ...bankTx, id: 12, transactionId: undefined };
    const cryptoInput: CryptoInputInfo = {
      id: 21,
      transactionId: 2,
      inTxId: '0xin',
      amount: 1,
      assetName: 'ETH',
      blockchain: 'Ethereum',
    };
    const strayCryptoInput: CryptoInputInfo = { ...cryptoInput, id: 22, transactionId: undefined };
    const bankData: BankDataInfo = {
      id: 31,
      iban: 'CH00DATA',
      name: 'Holder',
      status: 'Approved',
      approved: true,
      manualApproved: false,
      active: true,
      created: '2026-01-01',
    };
    const rows = [
      tx({ id: 1, uid: 'T-BANK', bankDataId: 31 }),
      tx({
        id: 2,
        uid: 'T-CRYPTO',
        type: 'BuyFiat',
        fiatOutput: { id: 41, amount: 9, currency: 'EUR', bank: { id: 5, name: 'Bank', iban: 'CH00BANK' } },
      }),
    ];

    const { rerender } = renderTable({
      transactions: rows,
      bankTxs: [bankTx, strayBankTx],
      cryptoInputs: [cryptoInput, strayCryptoInput],
      bankDatas: [bankData],
    });

    await click(screen.getByRole('button', { name: '11' }));
    await click(screen.getByRole('button', { name: '31' }));
    await click(screen.getByRole('button', { name: '21' }));
    await click(screen.getByRole('button', { name: '41' }));
    expect(onExpandBankTx).toHaveBeenLastCalledWith(11);
    expect(onExpandBankData).toHaveBeenLastCalledWith(31);
    expect(onExpandCryptoInput).toHaveBeenLastCalledWith(21);
    expect(onExpandFiatOutput).toHaveBeenLastCalledWith(41);

    expanded = { bankTx: 11, bankData: 31, cryptoInput: 21, fiatOutput: 41 };
    rerender(<></>);
    renderTable({
      transactions: rows,
      bankTxs: [bankTx, strayBankTx],
      cryptoInputs: [cryptoInput, strayCryptoInput],
      bankDatas: [bankData],
    });

    expect(screen.getByText('IBAN=CH00TEST')).toBeInTheDocument();
    expect(screen.getByText('IBAN=CH00DATA')).toBeInTheDocument();
    expect(screen.getByText('badge:Approved')).toBeInTheDocument();
    expect(screen.getByText('bool:false')).toBeInTheDocument();
    expect(screen.getByText('Asset=ETH (Ethereum)')).toBeInTheDocument();
    expect(screen.getByText('Amount (buyFiat possibly batched)=9 EUR')).toBeInTheDocument();
    expect(screen.getByText('Bank Name=Bank')).toBeInTheDocument();

    await click(screen.getByRole('button', { name: '11' }));
    await click(screen.getByRole('button', { name: '31' }));
    await click(screen.getByRole('button', { name: '21' }));
    await click(screen.getByRole('button', { name: '41' }));
    expect(onExpandBankTx).toHaveBeenLastCalledWith(undefined);
    expect(onExpandBankData).toHaveBeenLastCalledWith(undefined);
    expect(onExpandCryptoInput).toHaveBeenLastCalledWith(undefined);
    expect(onExpandFiatOutput).toHaveBeenLastCalledWith(undefined);
  });

  it('shows the optional fields of the expanded rows only when they are set', () => {
    const bankData: BankDataInfo = {
      id: 32,
      iban: 'CH00DATA2',
      name: 'Holder',
      approved: false,
      active: false,
      created: '2026-01-01',
    };
    const cryptoInput: CryptoInputInfo = {
      id: 23,
      transactionId: 3,
      inTxId: '0xin2',
      amount: 2,
      blockchain: 'Bitcoin',
    };
    const fiatOutputFull = {
      id: 42,
      amount: 7,
      address: 'Street',
      houseNumber: '1',
      zip: '8000',
      city: 'Zurich',
      valutaDate: '2026-02-01',
      isReadyDate: '2026-02-02',
      isTransmittedDate: '2026-02-03',
      isConfirmedDate: '2026-02-04',
      isApprovedDate: '2026-02-05',
      outputDate: '2026-02-06',
      isComplete: true,
    };
    expanded = { bankData: 32, cryptoInput: 23, fiatOutput: 42 };

    renderTable({
      transactions: [
        tx({ id: 3, uid: 'T-OPT', bankDataId: 32, fiatOutput: fiatOutputFull }),
        tx({ id: 4, uid: 'T-OPT-EMPTY', fiatOutput: { id: 42 } }),
      ],
      cryptoInputs: [cryptoInput],
      bankDatas: [bankData],
    });

    expect(screen.queryByText(/^Status:/)).not.toBeInTheDocument();
    expect(screen.queryByText('Manual Approved:')).not.toBeInTheDocument();
    expect(screen.getByText('Asset=Bitcoin')).toBeInTheDocument();
    expect(screen.getByText(/^Amount \(buyFiat possibly batched\)=7\s*$/)).toBeInTheDocument();
    expect(screen.getByText('Address=Street 1')).toBeInTheDocument();
    expect(screen.getByText('ZIP / City=8000 Zurich')).toBeInTheDocument();
    expect(screen.getByText('Valuta Date=date:2026-02-01')).toBeInTheDocument();
    expect(screen.getByText('Ready Date=date:2026-02-02')).toBeInTheDocument();
    expect(screen.getByText('Transmitted Date=date:2026-02-03')).toBeInTheDocument();
    expect(screen.getByText('Confirmed Date=date:2026-02-04')).toBeInTheDocument();
    expect(screen.getByText('Approved Date=date:2026-02-05')).toBeInTheDocument();
    expect(screen.getByText('Output Date=date:2026-02-06')).toBeInTheDocument();
    expect(screen.getByText('Completed=true')).toBeInTheDocument();

    expect(screen.getByText('Amount (buyFiat possibly batched)=')).toBeInTheDocument();
    expect(screen.getByText('Address=')).toBeInTheDocument();
    expect(screen.getByText('ZIP / City=')).toBeInTheDocument();
    expect(screen.getByText('Completed=')).toBeInTheDocument();
    expect(screen.getAllByText('Bank ID=')).toHaveLength(2);
  });

  it('keeps an unlinked bank data id as text and tolerates missing lookup lists', () => {
    renderTable({
      transactions: [tx({ id: 5, uid: 'T-NOLISTS', bankDataId: 99 })],
      bankTxs: undefined,
      cryptoInputs: undefined,
      bankDatas: undefined,
    });

    const row = screen.getByText('T-NOLISTS').closest('tr') as HTMLElement;
    expect(row.children[10]).toHaveTextContent('-');
    expect(row.children[11]).toHaveTextContent('99');
  });
});

describe('TransactionsTable PDFs', () => {
  it('downloads the transaction PDF and shows the progress', async () => {
    const download = deferred<void>();
    mockDownloadTransactionPdf.mockReturnValue(download.promise);
    renderTable({ transactions: [tx()] });

    await click(screen.getByRole('button', { name: 'PDF' }));
    expect(screen.getByRole('button', { name: 'Downloading...' })).toBeDisabled();
    expect(mockDownloadTransactionPdf).toHaveBeenCalledWith(1);

    await act(async () => {
      download.resolve();
    });
    expect(screen.getByRole('button', { name: 'PDF' })).toBeEnabled();
  });

  it.each([
    [new Error('PDF server error'), 'PDF server error'],
    ['broken', 'PDF download failed'],
  ])('shows a failed PDF download (%s)', async (failure, message) => {
    mockDownloadTransactionPdf.mockRejectedValue(failure);
    renderTable({ transactions: [tx()] });

    await click(screen.getByRole('button', { name: 'PDF' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('generates the onramp transaction and account PDFs with the linked records', async () => {
    const bankTx: BankTxInfo = {
      id: 11,
      transactionId: 100,
      accountServiceRef: 'REF-1',
      amount: 10,
      currency: 'CHF',
      type: 'BuyCrypto',
    };
    const bankData: BankDataInfo = {
      id: 31,
      iban: 'CH00DATA',
      name: 'Holder',
      approved: true,
      active: true,
      created: '2026-01-01',
    };
    const cryptoInput: CryptoInputInfo = { id: 21, transactionId: 100, inTxId: '0xin', amount: 1 };
    const row = tx({ bankDataId: 31 });
    renderTable({ transactions: [row], bankTxs: [bankTx], bankDatas: [bankData], cryptoInputs: [cryptoInput] });

    await click(screen.getByText(row.uid));
    await click(await screen.findByRole('button', { name: 'Transaction PDF (DE)' }));
    await click(screen.getByRole('button', { name: 'Transaction PDF (EN)' }));
    await click(screen.getByRole('button', { name: 'Account PDF (DE)' }));
    await click(screen.getByRole('button', { name: 'Account PDF (EN)' }));

    await waitFor(() => expect(mockGenerateAccountInfoPdf).toHaveBeenCalledTimes(2));
    expect(mockGenerateTransactionPdf).toHaveBeenCalledWith({
      transaction: row,
      bankTx,
      cryptoInput,
      userData,
      ramp: 'onramp',
      lang: 'de',
    });
    expect(mockGenerateTransactionPdf).toHaveBeenLastCalledWith(expect.objectContaining({ lang: 'en' }));
    expect(mockGenerateAccountInfoPdf).toHaveBeenCalledWith({
      userData,
      transaction: row,
      bankTx,
      bankData,
      lang: 'de',
    });
    expect(mockGenerateAccountInfoPdf).toHaveBeenLastCalledWith(expect.objectContaining({ lang: 'en' }));
  });

  it('generates the offramp PDFs without linked records or lookup lists', async () => {
    const row = tx({ type: 'BuyFiat', uid: 'T-OFFRAMP' });
    renderTable({ transactions: [row], bankTxs: undefined, cryptoInputs: undefined, bankDatas: undefined });

    await click(screen.getByText(row.uid));
    await click(await screen.findByRole('button', { name: 'Transaction PDF (DE)' }));
    await click(screen.getByRole('button', { name: 'Account PDF (DE)' }));

    await waitFor(() => expect(mockGenerateAccountInfoPdf).toHaveBeenCalledTimes(1));
    expect(mockGenerateTransactionPdf).toHaveBeenCalledWith(
      expect.objectContaining({ ramp: 'offramp', bankTx: undefined, cryptoInput: undefined }),
    );
    expect(mockGenerateAccountInfoPdf).toHaveBeenCalledWith(
      expect.objectContaining({ bankTx: undefined, bankData: undefined }),
    );
  });

  it('looks up bank data for the account PDF only through the list it was given', async () => {
    const row = tx({ type: 'BuyFiat', uid: 'T-OFFRAMP-ID', bankDataId: 31 });
    renderTable({ transactions: [row], bankDatas: undefined });

    await click(screen.getByText(row.uid));
    await click(await screen.findByRole('button', { name: 'Account PDF (EN)' }));

    await waitFor(() =>
      expect(mockGenerateAccountInfoPdf).toHaveBeenCalledWith(expect.objectContaining({ bankData: undefined })),
    );
  });
});

describe('TransactionsTable transaction details', () => {
  it('shows a spinner while loading, collapses, and reuses loaded details', async () => {
    const load = deferred<Transaction>();
    mockGetTransactionByUid.mockReturnValueOnce(load.promise);
    const row = tx();
    renderTable({ transactions: [row] });

    await click(screen.getByText(row.uid));
    expect(screen.getByText('Loading details')).toBeInTheDocument();

    await act(async () => {
      load.resolve(detail('Processing'));
    });
    expect(screen.getByText('detail rows')).toBeInTheDocument();

    await click(screen.getByText(row.uid));
    expect(screen.queryByText('detail rows')).not.toBeInTheDocument();

    await click(screen.getByText(row.uid));
    expect(screen.getByText('detail rows')).toBeInTheDocument();
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
  });

  it.each([
    [new Error('Not found'), 'Not found'],
    ['broken', 'Failed to load transaction details'],
  ])('shows a failed detail load (%s)', async (failure, message) => {
    mockGetTransactionByUid.mockRejectedValueOnce(failure);
    const row = tx();
    renderTable({ transactions: [row] });

    await click(screen.getByText(row.uid));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it.each([
    { name: 'answer', settle: (load: ReturnType<typeof deferred<Transaction>>) => load.resolve(detail('Stopped')) },
    {
      name: 'failure',
      settle: (load: ReturnType<typeof deferred<Transaction>>) => load.reject(new Error('Older load failed')),
    },
  ])('drops the $name of an older load after the row was closed and opened again', async ({ settle }) => {
    const older = deferred<Transaction>();
    const newer = deferred<Transaction>();
    mockGetTransactionByUid.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const row = tx();
    renderTable({ transactions: [row] });

    await click(screen.getByText(row.uid));
    await click(screen.getByText(row.uid));
    await click(screen.getByText(row.uid));
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);

    // The older load answers first: the row keeps waiting for the newer one.
    await act(async () => {
      settle(older);
    });
    expect(screen.getByText('Loading details')).toBeInTheDocument();
    expect(screen.queryByText('Older load failed')).not.toBeInTheDocument();

    await act(async () => {
      newer.resolve(detail('Processing'));
    });
    expect(screen.queryByText('Loading details')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
  });

  it('keeps the newer details when an older load answers last', async () => {
    const older = deferred<Transaction>();
    mockGetTransactionByUid.mockReturnValueOnce(older.promise).mockResolvedValueOnce(detail('Processing'));
    const row = tx();
    renderTable({ transactions: [row] });

    await click(screen.getByText(row.uid));
    await click(screen.getByText(row.uid));
    await click(screen.getByText(row.uid));
    expect(await screen.findByRole('button', { name: 'Stop' })).toBeInTheDocument();

    await act(async () => {
      older.resolve(detail('Stopped'));
    });
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument();
  });

  it('keeps the spinner of a second row when the load of the first one ends', async () => {
    const first = deferred<Transaction>();
    const second = deferred<Transaction>();
    mockGetTransactionByUid.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderTable({ transactions: [tx(), tx({ id: 101, uid: 'T-TAB-101' })] });

    await click(screen.getByText('T-TAB-100'));
    await click(screen.getByText('T-TAB-101'));
    await act(async () => {
      first.resolve(detail('Processing'));
    });
    expect(screen.getByText('Loading details')).toBeInTheDocument();

    await act(async () => {
      second.resolve(detail('Processing'));
    });
    expect(screen.queryByText('Loading details')).not.toBeInTheDocument();
    expect(screen.getByText('detail rows')).toBeInTheDocument();
  });

  it('shows nothing for a row opened from outside before any detail was requested', () => {
    const row = tx();
    renderTable({ transactions: [row], initialExpandedTxUid: row.uid });

    const detailCell = screen.getByText(row.uid).closest('tr')?.nextElementSibling?.firstElementChild as HTMLElement;
    expect(detailCell).toHaveAttribute('colspan', '16');
    expect(detailCell).toBeEmptyDOMElement();
    expect(mockGetTransactionByUid).not.toHaveBeenCalled();
  });

  it('shows no action row for a transaction without any action', async () => {
    const row = tx({ type: 'Internal', uid: 'T-INTERNAL' });
    mockGetTransactionByUid.mockResolvedValue(detail('Completed'));
    renderTable({ transactions: [row] });

    await click(screen.getByText(row.uid));

    expect(await screen.findByText('detail rows')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /PDF \(DE\)/ })).not.toBeInTheDocument();
  });

  it('shows the actions of a staff member without action rights as PDFs only', async () => {
    const bankTx: BankTxInfo = {
      id: 11,
      transactionId: 100,
      accountServiceRef: 'REF-1',
      amount: 10,
      currency: 'CHF',
      type: 'BuyCrypto',
    };
    mockGetTransactionByUid.mockResolvedValue(detail('Stopped'));
    const row = tx();
    renderTable({ transactions: [row], bankTxs: [bankTx], canPerformActions: false });

    await click(screen.getByText(row.uid));

    expect(await screen.findByRole('button', { name: 'Transaction PDF (DE)' })).toBeInTheDocument();
    for (const name of ['Stop', 'Stopped', 'Resume', 'Chargeback', 'Recall', 'Change route']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });
});

describe('TransactionsTable stop and resume', () => {
  it('shows Stopped for a stopped transaction and hides stop and resume once completed', async () => {
    mockGetTransactionByUid.mockResolvedValue(detail('Stopped'));
    renderTable({ transactions: [tx(), tx({ id: 101, uid: 'T-DONE', isCompleted: true })] });

    await click(screen.getByText('T-TAB-100'));
    expect(await screen.findByRole('button', { name: 'Stopped' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Resume' })).toBeEnabled();

    // Only one detail row is open at a time: opening the completed one closes the first.
    await click(screen.getByText('T-DONE'));
    expect(await screen.findByRole('button', { name: 'Transaction PDF (DE)' })).toBeInTheDocument();
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);
    for (const name of ['Stop', 'Stopped', 'Resume', 'Change route']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('shows Stopping... while the stop runs and stops without a refresh callback', async () => {
    const stop = deferred<void>();
    mockStopTransaction.mockReturnValue(stop.promise);
    renderTable({ transactions: [tx()] });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    const stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);

    expect(screen.getByRole('button', { name: 'Stopping...' })).toBeDisabled();

    await act(async () => {
      stop.resolve();
    });
    await waitFor(() => expect(screen.queryByText('Transaktion stoppen')).not.toBeInTheDocument());
    expect(mockStopTransaction).toHaveBeenCalledWith(100);
  });

  it.each([
    [new Error('Transaction already stopped'), 'Transaction already stopped'],
    ['broken', 'Stop failed'],
  ])('reports a failed stop (%s) inside the dialog and keeps it open', async (failure, message) => {
    mockStopTransaction.mockRejectedValue(failure);
    renderTable({ transactions: [tx()] });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    const stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);

    const dialog = dialogPanel('Transaktion stoppen');
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    expect(screen.getAllByText(message)).toHaveLength(1);
  });

  it('clears the stop error when the dialog is cancelled and opened again', async () => {
    mockStopTransaction.mockRejectedValue(new Error('Transaction already stopped'));
    renderTable({ transactions: [tx()] });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    const stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    expect(await screen.findByText('Transaction already stopped')).toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Transaction already stopped')).not.toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Stop' }));
    expect(
      within(dialogPanel('Transaktion stoppen')).queryByText('Transaction already stopped'),
    ).not.toBeInTheDocument();
  });

  it('reloads the list and the details after a refused stop', async () => {
    const onStatusChanged = jest.fn();
    mockStopTransaction.mockRejectedValue(new Error('Transaction is already stopped'));
    renderTable({ transactions: [tx()], onStatusChanged });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    const stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);

    expect(await screen.findByText('Transaction is already stopped')).toBeInTheDocument();
    expect(onStatusChanged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));
    expect(mockGetTransactionByUid).toHaveBeenLastCalledWith('T-TAB-100');
  });

  it('keeps the Stop of a row disabled while its stop still reloads, also after another row stopped', async () => {
    const refreshA = deferred<Transaction>();
    mockStopTransaction.mockResolvedValue(undefined);
    mockGetTransactionByUid
      .mockResolvedValueOnce(detail('Processing'))
      .mockReturnValueOnce(refreshA.promise)
      .mockResolvedValueOnce(detail('Processing'))
      .mockResolvedValueOnce(detail('Stopped'));
    renderTable({ transactions: [tx(), tx({ id: 101, uid: 'T-TAB-101' })], onStatusChanged: jest.fn() });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    let stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    await waitFor(() => expect(screen.queryByText('Transaktion stoppen')).not.toBeInTheDocument());

    await click(screen.getByText('T-TAB-101'));
    stopButtons = await screen.findAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    await waitFor(() => expect(screen.queryByText('Transaktion stoppen')).not.toBeInTheDocument());
    expect(mockStopTransaction).toHaveBeenCalledTimes(2);

    // Row A's first stop still waits for its detail reload: its Stop stays disabled.
    await click(screen.getByText('T-TAB-100'));
    expect(screen.getByRole('button', { name: 'Stop' })).toBeDisabled();

    await act(async () => {
      refreshA.resolve(detail('Stopped'));
    });
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();
  });

  const stopAndResume = [
    { action: 'Stop', state: 'Processing', title: 'Transaktion stoppen', call: mockStopTransaction },
    { action: 'Resume', state: 'Stopped', title: 'Transaktion fortsetzen', call: mockResumeTransaction },
  ];

  it.each(stopAndResume)(
    'no longer confirms an open $action once the permission is withdrawn, and says why',
    async ({ action, state, title, call }) => {
      const notice = 'Du darfst auf diesem Konto keine Transaktionen mehr bearbeiten.';
      mockGetTransactionByUid.mockResolvedValue(detail(state));
      const { withdrawActions } = renderTable({ transactions: [tx()] });

      await click(screen.getByText('T-TAB-100'));
      await click(await screen.findByRole('button', { name: action }));
      const dialog = within(dialogPanel(title));
      expect(dialog.getByRole('button', { name: action })).toBeEnabled();
      expect(dialog.queryByText(notice)).not.toBeInTheDocument();

      withdrawActions();
      expect(dialog.getByText(notice)).toBeInTheDocument();
      expect(dialog.getByRole('button', { name: action })).toBeDisabled();
      await click(dialog.getByRole('button', { name: action }));
      expect(call).not.toHaveBeenCalled();

      await click(dialog.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByText(title)).not.toBeInTheDocument();
    },
  );

  it.each(stopAndResume)(
    'names the withdrawn permission besides the API message when the reload of a refused $action withdraws it',
    async ({ action, state, title, call }) => {
      const notice = 'Du darfst auf diesem Konto keine Transaktionen mehr bearbeiten.';
      let withdraw: () => void = () => undefined;
      call.mockRejectedValue(new Error('Transaction action refused'));
      mockGetTransactionByUid.mockResolvedValue(detail(state));
      const { withdrawActions } = renderTable({ transactions: [tx()], onStatusChanged: () => withdraw() });
      withdraw = withdrawActions;

      await click(screen.getByText('T-TAB-100'));
      await click(await screen.findByRole('button', { name: action }));
      const dialog = within(dialogPanel(title));
      await click(dialog.getByRole('button', { name: action }));

      expect(await dialog.findByText('Transaction action refused')).toBeInTheDocument();
      expect(dialog.getByText(notice)).toBeInTheDocument();
      expect(dialog.getByRole('button', { name: action })).toBeDisabled();
      expect(call).toHaveBeenCalledTimes(1);
    },
  );

  // The page behind an open dialog stays reachable with the keyboard, so another row can be opened meanwhile.
  it.each(
    stopAndResume.flatMap((row) => [
      { ...row, outcome: 'succeeds', settle: (d: ReturnType<typeof deferred<void>>) => d.resolve() },
      {
        ...row,
        outcome: 'is refused',
        settle: (d: ReturnType<typeof deferred<void>>) => d.reject(new Error('Refused for the first')),
      },
    ]),
  )('leaves the $action dialog of another transaction alone when the first one $outcome', async (row) => {
    const { action, state, title, call, settle } = row;
    const first = deferred<void>();
    call.mockReturnValue(first.promise);
    mockGetTransactionByUid.mockResolvedValue(detail(state));
    renderTable({ transactions: [tx(), tx({ id: 101, uid: 'T-TAB-101' })], onStatusChanged: jest.fn() });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: action }));
    await click(within(dialogPanel(title)).getByRole('button', { name: action }));
    expect(call).toHaveBeenCalledWith(100);

    await click(screen.getByText('T-TAB-101'));
    await waitFor(() => expect(screen.getAllByRole('button', { name: action })).toHaveLength(2));
    await click(screen.getAllByRole('button', { name: action })[0]);
    expect(within(dialogPanel(title)).getByRole('button', { name: action })).toBeEnabled();

    await act(async () => {
      settle(first);
    });
    expect(within(dialogPanel(title)).getByRole('button', { name: action })).toBeEnabled();
    expect(screen.queryByText('Refused for the first')).not.toBeInTheDocument();
  });

  it('cancels the stop dialog', async () => {
    renderTable({ transactions: [tx()] });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    await click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByText('Transaktion stoppen')).not.toBeInTheDocument();
    expect(mockStopTransaction).not.toHaveBeenCalled();
  });

  it('skips the detail refresh when the stopped transaction left the list meanwhile', async () => {
    mockStopTransaction.mockResolvedValue(undefined);
    const onStatusChanged = jest.fn();
    const { dropRows } = renderTable({ transactions: [tx()], onStatusChanged });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    dropRows();
    await click(screen.getByRole('button', { name: 'Stop' }));

    await waitFor(() => expect(onStatusChanged).toHaveBeenCalledTimes(1));
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
  });

  it('keeps the stop loading state of a second transaction when the first refresh settles', async () => {
    const refreshA = deferred<Transaction>();
    const stopB = deferred<void>();
    mockStopTransaction.mockResolvedValueOnce(undefined).mockReturnValueOnce(stopB.promise);
    mockGetTransactionByUid
      .mockResolvedValueOnce(detail('Processing'))
      .mockReturnValueOnce(refreshA.promise)
      .mockResolvedValueOnce(detail('Processing'));
    renderTable({ transactions: [tx(), tx({ id: 101, uid: 'T-TAB-101' })], onStatusChanged: jest.fn() });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    let stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    await waitFor(() => expect(screen.queryByText('Transaktion stoppen')).not.toBeInTheDocument());

    await click(screen.getByText('T-TAB-101'));
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(3));
    stopButtons = await screen.findAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    await waitFor(() => expect(mockStopTransaction).toHaveBeenCalledTimes(2));

    await act(async () => {
      refreshA.resolve(detail('Stopped'));
    });
    expect(screen.getByRole('button', { name: 'Stopping...' })).toBeDisabled();

    await act(async () => {
      stopB.resolve();
    });
  });

  it('shows Resuming... while the resume runs and resumes without a refresh callback', async () => {
    const resume = deferred<void>();
    mockResumeTransaction.mockReturnValue(resume.promise);
    mockGetTransactionByUid.mockResolvedValue(detail('Stopped'));
    renderTable({ transactions: [tx()] });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Resume' }));
    const resumeButtons = screen.getAllByRole('button', { name: 'Resume' });
    await click(resumeButtons[resumeButtons.length - 1]);

    expect(screen.getByRole('button', { name: 'Resuming...' })).toBeDisabled();

    await act(async () => {
      resume.resolve();
    });
    await waitFor(() => expect(screen.queryByText('Transaktion fortsetzen')).not.toBeInTheDocument());
  });

  it('reports a resume failure that is no Error with a generic text inside the dialog', async () => {
    mockResumeTransaction.mockRejectedValue('broken');
    mockGetTransactionByUid.mockResolvedValue(detail('Stopped'));
    renderTable({ transactions: [tx()] });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Resume' }));
    const resumeButtons = screen.getAllByRole('button', { name: 'Resume' });
    await click(resumeButtons[resumeButtons.length - 1]);

    expect(await within(dialogPanel('Transaktion fortsetzen')).findByText('Resume failed')).toBeInTheDocument();
    expect(screen.getAllByText('Resume failed')).toHaveLength(1);
  });

  it('reloads the list and the details after a refused resume', async () => {
    const onStatusChanged = jest.fn();
    mockResumeTransaction.mockRejectedValue(new Error('Transaction is not stopped'));
    mockGetTransactionByUid.mockResolvedValue(detail('Stopped'));
    renderTable({ transactions: [tx()], onStatusChanged });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Resume' }));
    const resumeButtons = screen.getAllByRole('button', { name: 'Resume' });
    await click(resumeButtons[resumeButtons.length - 1]);

    expect(await screen.findByText('Transaction is not stopped')).toBeInTheDocument();
    expect(onStatusChanged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));
  });

  it('clears the resume error when the dialog is cancelled and opened again', async () => {
    mockResumeTransaction.mockRejectedValue(new Error('Only transactions with passed AML check can be resumed'));
    mockGetTransactionByUid.mockResolvedValue(detail('Stopped'));
    renderTable({ transactions: [tx()] });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Resume' }));
    const resumeButtons = screen.getAllByRole('button', { name: 'Resume' });
    await click(resumeButtons[resumeButtons.length - 1]);
    expect(await screen.findByText('Only transactions with passed AML check can be resumed')).toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Transaktion fortsetzen')).not.toBeInTheDocument();
    expect(screen.queryByText('Only transactions with passed AML check can be resumed')).not.toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Resume' }));
    expect(
      within(dialogPanel('Transaktion fortsetzen')).queryByText(
        'Only transactions with passed AML check can be resumed',
      ),
    ).not.toBeInTheDocument();
  });

  it('skips the detail refresh when the resumed transaction left the list meanwhile', async () => {
    mockResumeTransaction.mockResolvedValue(undefined);
    mockGetTransactionByUid.mockResolvedValue(detail('Stopped'));
    const onStatusChanged = jest.fn();
    const { dropRows } = renderTable({ transactions: [tx()], onStatusChanged });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Resume' }));
    dropRows();
    await click(screen.getByRole('button', { name: 'Resume' }));

    await waitFor(() => expect(onStatusChanged).toHaveBeenCalledTimes(1));
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
  });

  it('reports a failed refresh that is no Error with a generic text', async () => {
    mockResumeTransaction.mockResolvedValue(undefined);
    mockGetTransactionByUid.mockResolvedValueOnce(detail('Stopped')).mockRejectedValueOnce('broken');
    renderTable({ transactions: [tx()], onStatusChanged: jest.fn() });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Resume' }));
    const resumeButtons = screen.getAllByRole('button', { name: 'Resume' });
    await click(resumeButtons[resumeButtons.length - 1]);

    expect(await screen.findByText('Failed to refresh transaction details')).toBeInTheDocument();
  });
});

describe('TransactionsTable chargeback and recall', () => {
  const bankTx: BankTxInfo = {
    id: 11,
    transactionId: 100,
    accountServiceRef: 'REF-1',
    amount: 10,
    currency: 'CHF',
    type: 'BuyCrypto',
  };

  it.each(['Failed', 'CheckPending', 'KycRequired', 'LimitExceeded', 'Unassigned'])(
    'offers a chargeback in the state %s',
    async (state) => {
      mockGetTransactionByUid.mockResolvedValue(detail(state));
      renderTable({ transactions: [tx()] });

      await click(screen.getByText('T-TAB-100'));

      expect(await screen.findByRole('button', { name: 'Chargeback' })).toBeInTheDocument();
    },
  );

  it('offers no chargeback once a chargeback amount is set or in another state', async () => {
    mockGetTransactionByUid
      .mockResolvedValueOnce(detail('Failed', { chargebackAmount: 10 }))
      .mockResolvedValueOnce(detail('Processing'));
    renderTable({ transactions: [tx(), tx({ id: 101, uid: 'T-TAB-101' })] });

    await click(screen.getByText('T-TAB-100'));
    await click(screen.getByText('T-TAB-101'));
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));

    expect(screen.queryByRole('button', { name: 'Chargeback' })).not.toBeInTheDocument();
  });

  it('opens the chargeback, refreshes the details and the list after it, and closes it', async () => {
    mockGetTransactionByUid.mockResolvedValueOnce(detail('Failed')).mockResolvedValueOnce(detail('Processing'));
    const onStatusChanged = jest.fn();
    renderTable({ transactions: [tx()], onStatusChanged });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Chargeback' }));
    expect(screen.getByText('chargeback modal 100 BuyCrypto BankTx')).toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'close chargeback' }));
    expect(screen.queryByText(/chargeback modal/)).not.toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Chargeback' }));
    await click(screen.getByRole('button', { name: 'chargeback done' }));

    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));
    expect(onStatusChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/chargeback modal/)).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Chargeback' })).not.toBeInTheDocument();
  });

  it('shows a failed detail refresh after a chargeback instead of losing it', async () => {
    mockGetTransactionByUid.mockResolvedValueOnce(detail('Failed')).mockRejectedValueOnce(new Error('Refresh failed'));
    renderTable({ transactions: [tx()] });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Chargeback' }));
    await click(screen.getByRole('button', { name: 'chargeback done' }));

    expect(await screen.findByText('Refresh failed')).toBeInTheDocument();
  });

  it('closes a chargeback whose transaction left the list without a refresh', async () => {
    mockGetTransactionByUid.mockResolvedValue(detail('Failed'));
    const { dropRows } = renderTable({ transactions: [tx()] });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Chargeback' }));
    dropRows();
    expect(screen.getByText('chargeback modal 100 undefined undefined')).toBeInTheDocument();
    await click(screen.getByRole('button', { name: 'chargeback done' }));

    expect(screen.queryByText(/chargeback modal/)).not.toBeInTheDocument();
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
  });

  it('reloads the list after a chargeback whose transaction left the list', async () => {
    mockGetTransactionByUid.mockResolvedValue(detail('Failed'));
    const onStatusChanged = jest.fn();
    const { dropRows } = renderTable({ transactions: [tx()], onStatusChanged });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Chargeback' }));
    dropRows();
    await click(screen.getByRole('button', { name: 'chargeback done' }));

    expect(screen.queryByText(/chargeback modal/)).not.toBeInTheDocument();
    expect(onStatusChanged).toHaveBeenCalledTimes(1);
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
  });

  it('opens and closes a recall for the bank tx and after its success', async () => {
    renderTable({ transactions: [tx()], bankTxs: [bankTx] });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Recall' }));
    expect(screen.getByText('recall modal 11')).toBeInTheDocument();
    await click(screen.getByRole('button', { name: 'close recall' }));
    expect(screen.queryByText('recall modal 11')).not.toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Recall' }));
    await click(screen.getByRole('button', { name: 'recall done' }));
    expect(screen.queryByText('recall modal 11')).not.toBeInTheDocument();
  });

  it('shows an existing recall instead of offering a new one, also without action rights', async () => {
    const recalled: BankTxInfo = {
      ...bankTx,
      recall: { id: 51, created: '2026-01-01', sequence: 1, comment: 'c', fee: 0 },
    };
    renderTable({
      transactions: [tx({ type: 'Internal' })],
      bankTxs: [recalled],
      canPerformActions: false,
    });

    await click(screen.getByText('T-TAB-100'));
    await click(await screen.findByRole('button', { name: 'Recall #51' }));
    expect(screen.queryByRole('button', { name: 'Recall' })).not.toBeInTheDocument();
    expect(screen.getByText('recall details 51')).toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'close recall details' }));
    expect(screen.queryByText('recall details 51')).not.toBeInTheDocument();
  });

  it('offers a recall to a transaction without other actions', async () => {
    mockGetTransactionByUid.mockResolvedValue(detail('Completed'));
    renderTable({ transactions: [tx({ type: 'Internal' })], bankTxs: [bankTx] });

    await click(screen.getByText('T-TAB-100'));

    expect(await screen.findByRole('button', { name: 'Recall' })).toBeInTheDocument();
  });

  it('offers a chargeback to a transaction without other actions', async () => {
    mockGetTransactionByUid.mockResolvedValue(detail('Failed'));
    renderTable({ transactions: [tx({ type: 'Internal' })] });

    await click(screen.getByText('T-TAB-100'));

    expect(await screen.findByRole('button', { name: 'Chargeback' })).toBeInTheDocument();
  });
});
