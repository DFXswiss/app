// Wiring test: the customer page of the compliance area with its real transactions tab. The screen keeps which
// transaction is expanded and its details while another tab is open; an account switch drops both.

let mockUserDataId = '12';
const mockGetUserData = jest.fn();
const mockGetTransactionByUid = jest.fn();
const mockStopTransaction = jest.fn();
const mockResumeTransaction = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  TransactionState: {
    FAILED: 'Failed',
    CHECK_PENDING: 'CheckPending',
    KYC_REQUIRED: 'KycRequired',
    LIMIT_EXCEEDED: 'LimitExceeded',
    UNASSIGNED: 'Unassigned',
  },
  useTransaction: () => ({ getTransactionByUid: mockGetTransactionByUid }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'sm', LG: 'lg' },
  StyledLoadingSpinner: ({ size }: { size: string }) => <div>{size === 'sm' ? 'Loading details' : 'Loading page'}</div>,
  StyledIconButton: () => null,
  IconColor: { BLUE: 'blue' },
  IconSize: { MD: 'md' },
  IconVariant: { FILE: 'file' },
}));

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
  useParams: () => ({ id: mockUserDataId }),
}));

jest.mock('src/components/compliance/detail-tabs', () => ({
  UsersTable: () => <div>users table</div>,
  KycStepsTable: () => null,
  KycLogsTable: () => null,
  BankDatasTable: () => null,
  VirtualIbansTable: () => null,
  BuyRoutesTable: () => null,
  SellRoutesTable: () => null,
  SwapRoutesTable: () => null,
  RefRewardsTable: () => null,
  NotificationsTable: () => null,
}));
jest.mock('src/components/compliance/file-preview-panel', () => ({ FilePreviewPanel: () => null }));
jest.mock('src/components/compliance/ip-logs-panel', () => ({ IpLogsPanel: () => null }));
jest.mock('src/components/compliance/kyc-files-panel', () => ({ KycFilesPanel: () => null }));
jest.mock('src/components/compliance/notes-tab', () => ({ NotesTab: () => null }));
jest.mock('src/components/compliance/recommendation-panel', () => ({ RecommendationPanel: () => null }));
jest.mock('src/components/compliance/support-issues-panel', () => ({ SupportIssuesPanel: () => null }));
jest.mock('src/components/compliance/support-user-overview-panel', () => ({ SupportUserOverviewPanel: () => null }));
jest.mock('src/components/compliance/user-data-panel', () => ({ UserDataPanel: () => null }));
jest.mock('src/components/compliance/change-route-dialog', () => ({ ChangeRouteDialog: () => null }));
jest.mock('src/components/compliance/chargeback-modal', () => ({
  ChargebackModal: ({ isOpen, onSuccess }: any) =>
    isOpen ? (
      <button type="button" onClick={onSuccess}>
        confirm Chargeback
      </button>
    ) : null,
}));
jest.mock('src/components/compliance/recall-modal', () => ({ RecallModal: () => null }));
jest.mock('src/components/compliance/recall-details-modal', () => ({ RecallDetailsModal: () => null }));
jest.mock('src/components/confirm-dialog', () => ({
  ConfirmDialog: ({ confirmLabel, onConfirm }: any) => (
    <button type="button" onClick={onConfirm}>{`confirm ${confirmLabel}`}</button>
  ),
}));
jest.mock('src/components/error-hint', () => ({ ErrorHint: ({ message }: { message: string }) => <p>{message}</p> }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, key: string) => key }),
}));
jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    getUserData: mockGetUserData,
    stopTransaction: mockStopTransaction,
    resumeTransaction: mockResumeTransaction,
  }),
}));
jest.mock('src/hooks/guard.hook', () => ({ useSupportDashboardGuard: () => undefined }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/hooks/split-pane.hook', () => ({
  useSplitPane: () => ({ containerRef: { current: null }, splitPercent: 40, setSplitPercent: jest.fn() }),
}));
jest.mock('src/util/utils', () => ({ saveBufferedFile: jest.fn() }));
jest.mock('src/util/compliance-helpers', () => ({
  statusBadge: (value: unknown) => String(value),
  boolBadge: (value: unknown) => String(value),
  formatDate: (value: string) => value,
  DetailRow: () => null,
  TransactionDetailRows: ({ tx }: { tx: { state: string } }) => <div>{`details: ${tx.state}`}</div>,
}));

import type { Transaction } from '@dfx.swiss/react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComplianceUserData } from 'src/hooks/compliance.hook';
import ComplianceUserScreen from 'src/screens/compliance-user.screen';

const UID = 'T-ACCOUNT-12';

function dossier(id: number): ComplianceUserData {
  return {
    userData: { id },
    permissions: { canPerformTransactionActions: true },
    transactions: [
      {
        id: 100 + id,
        uid: `T-ACCOUNT-${id}`,
        type: 'BuyCrypto',
        sourceType: 'BankTx',
        isCompleted: false,
        created: '2026-08-01',
      },
    ],
    users: [{}],
    bankTxs: [],
    cryptoInputs: [],
    bankDatas: [],
  } as unknown as ComplianceUserData;
}

const detail = (state: string): Transaction => ({ state }) as unknown as Transaction;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(element);
  });
}

async function openUsersTab(): Promise<void> {
  await click(screen.getByRole('button', { name: /^Users \(/ }));
  expect(screen.getByText('users table')).toBeInTheDocument();
  expect(screen.queryByText(UID)).not.toBeInTheDocument();
}

const openTransactionsTab = () => click(screen.getByRole('button', { name: /^Transactions \(/ }));

async function renderScreen() {
  const result = render(<ComplianceUserScreen />);
  await screen.findByText(UID);
  const openAccount = async (id: string): Promise<void> => {
    mockUserDataId = id;
    result.rerender(<ComplianceUserScreen />);
    await screen.findByText(`T-ACCOUNT-${id}`);
  };
  return { openAccount };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockUserDataId = '12';
  mockGetUserData.mockImplementation((id: number) => Promise.resolve(dossier(id)));
});

describe('the expanded transaction of the customer page across a tab switch', () => {
  it('still shows its details at once, and then what changed meanwhile', async () => {
    const refresh = deferred<Transaction>();
    mockGetTransactionByUid.mockResolvedValueOnce(detail('CheckPending')).mockReturnValueOnce(refresh.promise);
    await renderScreen();
    await click(screen.getByText(UID));
    expect(screen.getByRole('button', { name: 'Chargeback' })).toBeEnabled();

    await openUsersTab();
    await openTransactionsTab();
    expect(screen.getByText('details: CheckPending')).toBeInTheDocument();

    await act(async () => refresh.resolve(detail('Returned')));
    expect(screen.getByText('details: Returned')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Chargeback' })).not.toBeInTheDocument();
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);
  });

  it('still shows why its details failed to load', async () => {
    mockGetTransactionByUid.mockRejectedValue(new Error('Details not available'));
    await renderScreen();
    await click(screen.getByText(UID));
    expect(screen.getByText('Details not available')).toBeInTheDocument();

    await openUsersTab();
    await openTransactionsTab();

    expect(screen.getByText('Details not available')).toBeInTheDocument();
  });

  it('keeps waiting for details that were still loading, and shows them', async () => {
    const load = deferred<Transaction>();
    mockGetTransactionByUid.mockReturnValue(load.promise);
    await renderScreen();
    await click(screen.getByText(UID));

    await openUsersTab();
    await openTransactionsTab();
    expect(screen.getByText('Loading details')).toBeInTheDocument();

    await act(async () => load.resolve(detail('Processing')));
    expect(screen.getByText('details: Processing')).toBeInTheDocument();
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
  });

  it('shows the new state when a stop ends while another tab is open', async () => {
    const stop = deferred<void>();
    mockStopTransaction.mockReturnValue(stop.promise);
    mockGetTransactionByUid.mockResolvedValueOnce(detail('Processing')).mockResolvedValue(detail('Stopped'));
    await renderScreen();
    await click(screen.getByText(UID));
    await click(screen.getByRole('button', { name: 'Stop' }));
    await click(screen.getByRole('button', { name: 'confirm Stop' }));

    await openUsersTab();
    await act(async () => stop.resolve());
    await openTransactionsTab();

    expect(screen.getByText('details: Stopped')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stopped' })).toBeDisabled();
  });

  it.each([
    { action: 'Resume', before: 'Stopped', after: 'Processing' },
    { action: 'Chargeback', before: 'CheckPending', after: 'Returned' },
  ])('offers no second $action while the details still reload after the first', async ({ action, before, after }) => {
    const reload = deferred<Transaction>();
    mockResumeTransaction.mockResolvedValue(undefined);
    mockGetTransactionByUid.mockResolvedValueOnce(detail(before)).mockReturnValueOnce(reload.promise);
    await renderScreen();
    await click(screen.getByText(UID));
    await click(screen.getByRole('button', { name: action }));
    await click(screen.getByRole('button', { name: `confirm ${action}` }));

    await openUsersTab();
    await openTransactionsTab();
    expect(screen.getByRole('button', { name: action })).toBeDisabled();

    await act(async () => reload.resolve(detail(after)));
    expect(screen.getByText(`details: ${after}`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: action })).not.toBeInTheDocument();
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);
  });
});

it('a closed transaction loads its details again after a tab switch', async () => {
  mockGetTransactionByUid.mockResolvedValueOnce(detail('CheckPending')).mockResolvedValueOnce(detail('Returned'));
  await renderScreen();
  await click(screen.getByText(UID));
  await click(screen.getByText(UID));
  expect(screen.queryByText(/^details:/)).not.toBeInTheDocument();

  await openUsersTab();
  await openTransactionsTab();
  expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
  await click(screen.getByText(UID));

  expect(screen.getByText('details: Returned')).toBeInTheDocument();
});

it.each([
  { name: 'answer', settle: (load: ReturnType<typeof deferred<Transaction>>) => load.resolve(detail('CheckPending')) },
  {
    name: 'failure',
    settle: (load: ReturnType<typeof deferred<Transaction>>) => load.reject(new Error('Old load failed')),
  },
])('a closed transaction does not take over the late $name of a load from before a tab switch', async ({ settle }) => {
  const older = deferred<Transaction>();
  mockGetTransactionByUid.mockReturnValueOnce(older.promise).mockResolvedValueOnce(detail('Returned'));
  await renderScreen();
  await click(screen.getByText(UID));
  await click(screen.getByText(UID));

  await openUsersTab();
  await openTransactionsTab();
  await act(async () => settle(older));
  await click(screen.getByText(UID));

  expect(screen.getByText('details: Returned')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Chargeback' })).not.toBeInTheDocument();
  expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);
});

describe('the details of a transaction after an account switch', () => {
  it('are loaded again when the account is opened again', async () => {
    mockGetTransactionByUid.mockResolvedValueOnce(detail('Processing')).mockResolvedValueOnce(detail('Stopped'));
    const { openAccount } = await renderScreen();
    await click(screen.getByText(UID));

    await openAccount('13');
    await openAccount('12');
    expect(screen.queryByText(/^details:/)).not.toBeInTheDocument();
    await click(screen.getByText(UID));

    expect(screen.getByText('details: Stopped')).toBeInTheDocument();
  });

  it('do not bring back why an earlier load failed', async () => {
    mockGetTransactionByUid
      .mockRejectedValueOnce(new Error('Details not available'))
      .mockReturnValueOnce(deferred<Transaction>().promise);
    const { openAccount } = await renderScreen();
    await click(screen.getByText(UID));
    expect(screen.getByText('Details not available')).toBeInTheDocument();

    await openAccount('13');
    await openAccount('12');
    await click(screen.getByText(UID));

    expect(screen.getByText('Loading details')).toBeInTheDocument();
    expect(screen.queryByText('Details not available')).not.toBeInTheDocument();
  });

  it.each([
    { name: 'answer', settle: (load: ReturnType<typeof deferred<Transaction>>) => load.resolve(detail('Processing')) },
    {
      name: 'failure',
      settle: (load: ReturnType<typeof deferred<Transaction>>) => load.reject(new Error('Old load failed')),
    },
  ])('are not replaced by the late $name of a load from before the switch', async ({ settle }) => {
    const older = deferred<Transaction>();
    const newer = deferred<Transaction>();
    mockGetTransactionByUid.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const { openAccount } = await renderScreen();
    await click(screen.getByText(UID));

    await openAccount('13');
    await openAccount('12');
    await click(screen.getByText(UID));
    await act(async () => settle(older));
    expect(screen.getByText('Loading details')).toBeInTheDocument();

    await act(async () => newer.resolve(detail('Stopped')));
    expect(screen.getByText('details: Stopped')).toBeInTheDocument();
    expect(screen.queryByText('Old load failed')).not.toBeInTheDocument();
  });

  it('are loaded again when an old load answers before the transaction is opened again', async () => {
    const older = deferred<Transaction>();
    mockGetTransactionByUid.mockReturnValueOnce(older.promise).mockResolvedValueOnce(detail('Stopped'));
    const { openAccount } = await renderScreen();
    await click(screen.getByText(UID));

    await openAccount('13');
    await openAccount('12');
    await act(async () => older.resolve(detail('Processing')));
    await click(screen.getByText(UID));

    expect(screen.getByText('details: Stopped')).toBeInTheDocument();
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);
  });
});
