let mockRole = 'Compliance';
let mockUserDataId: string | undefined = '12';
const mockGetUserData = jest.fn();
const mockGetKycFile = jest.fn();
const mockDownloadUserFiles = jest.fn();
const mockNavigate = jest.fn();
const mockSetSplitPercent = jest.fn();
const mockHandleSplitDrag = jest.fn();
const mockSaveBufferedFile = jest.fn();
const mockCreateObjectURL = jest.fn();
const mockRevokeObjectURL = jest.fn();
const mockUserDataPanelRender = jest.fn();
let mockTransactionsTableProps: any;

jest.mock('@dfx.swiss/react', () => ({
  UserRole: { USER: 'User', VIP: 'VIP', SUPPORT: 'Support', COMPLIANCE: 'Compliance', ADMIN: 'Admin' },
  useAuthContext: () => ({ session: { role: mockRole } }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
  StyledIconButton: ({ icon, onClick, isLoading }: any) => (
    <button type="button" data-testid={`icon-${icon}`} data-loading={String(!!isLoading)} onClick={onClick} />
  ),
  IconColor: { BLUE: 'blue' },
  IconSize: { MD: 'md' },
  IconVariant: { FILE: 'file' },
}));

jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({ id: mockUserDataId }),
}));

jest.mock('src/components/compliance/detail-tabs', () => ({
  UsersTable: () => <div data-testid="users-table" />,
  KycStepsTable: () => <div data-testid="kyc-steps-table" />,
  KycLogsTable: () => <div data-testid="kyc-logs-table" />,
  BankDatasTable: () => <div data-testid="bank-datas-table" />,
  VirtualIbansTable: () => <div data-testid="virtual-ibans-table" />,
  BuyRoutesTable: () => <div data-testid="buy-routes-table" />,
  SellRoutesTable: () => <div data-testid="sell-routes-table" />,
  SwapRoutesTable: () => <div data-testid="swap-routes-table" />,
  RefRewardsTable: () => <div data-testid="ref-rewards-table" />,
  NotificationsTable: () => <div data-testid="notifications-table" />,
}));

jest.mock('src/components/compliance/transactions-tab', () => ({
  TransactionsTable: (props: any) => {
    mockTransactionsTableProps = props;
    return (
      <div data-testid="transactions-table">
        <span data-testid="buy-route-ids">{(props.buyRoutes ?? []).map((route: any) => route.id).join(',')}</span>
        <span data-testid="expanded-values">
          {[
            props.expandedBankTxId,
            props.expandedCryptoInputId,
            props.expandedBankDataId,
            props.expandedFiatOutputId,
            props.expandedTxUid,
          ]
            .map((value) => value ?? '-')
            .join('|')}
        </span>
        <button type="button" onClick={() => props.onExpandBankTx(11)}>
          expand bank tx
        </button>
        <button type="button" onClick={() => props.onExpandCryptoInput(22)}>
          expand crypto input
        </button>
        <button type="button" onClick={() => props.onExpandBankData(33)}>
          expand bank data
        </button>
        <button type="button" onClick={() => props.onExpandFiatOutput(44)}>
          expand fiat output
        </button>
        <button type="button" onClick={() => props.onExpandTxUid('tx-55')}>
          expand transaction uid
        </button>
        <button type="button" onClick={props.onStatusChanged}>
          refresh transactions
        </button>
      </div>
    );
  },
}));

jest.mock('src/components/compliance/file-preview-panel', () => ({
  FilePreviewPanel: ({ preview, onClose, onDownload }: any) => (
    <div data-testid="file-preview-panel">
      <span>{preview?.name ?? 'no preview'}</span>
      <span data-testid="preview-source">{preview ? `${preview.url ?? 'no url'}|${preview.contentType}` : ''}</span>
      <button type="button" onClick={onClose}>
        close preview
      </button>
      <button type="button" onClick={onDownload}>
        download preview
      </button>
    </div>
  ),
}));

jest.mock('src/components/compliance/ip-logs-panel', () => ({
  IpLogsPanel: () => <div data-testid="ip-logs-panel" />,
}));
jest.mock('src/components/compliance/kyc-files-panel', () => ({
  KycFilesPanel: ({ onOpenFile }: any) => (
    <div data-testid="kyc-files-panel">
      <button type="button" onClick={() => onOpenFile({ uid: 'file-1', name: 'selfie.jpg' })}>
        open file
      </button>
    </div>
  ),
}));
jest.mock('src/components/compliance/notes-tab', () => ({
  NotesTab: ({ onChange }: any) => (
    <div data-testid="notes-tab">
      <button type="button" onClick={onChange}>
        refresh notes
      </button>
    </div>
  ),
}));
jest.mock('src/components/compliance/recommendation-panel', () => ({
  RecommendationPanel: () => <div data-testid="recommendation-panel" />,
}));
jest.mock('src/components/compliance/support-issues-panel', () => ({
  SupportIssuesPanel: () => <div data-testid="support-issues-panel" />,
}));
jest.mock('src/components/compliance/support-user-overview-panel', () => ({
  SupportUserOverviewPanel: () => <div data-testid="support-overview-panel" />,
}));
jest.mock('src/components/compliance/user-data-panel', () => ({
  UserDataPanel: (props: any) => {
    mockUserDataPanelRender(props);
    return (
      <div data-testid="user-data-panel" data-wide={String(props.wide)} data-copy-kyc={String(props.canCopyKycLinks)}>
        <button type="button" onClick={props.onAccountAccessChanged}>
          refresh account access
        </button>
        <button type="button" onClick={props.onLimitRequestCreated}>
          refresh limit request
        </button>
        <button type="button" onClick={props.onCreateNote}>
          create note
        </button>
      </div>
    );
  },
}));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, key: string) => key }),
}));
jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    getUserData: mockGetUserData,
    getKycFile: mockGetKycFile,
    downloadUserFiles: mockDownloadUserFiles,
  }),
}));
jest.mock('src/hooks/guard.hook', () => ({ useSupportDashboardGuard: () => undefined }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/hooks/split-pane.hook', () => ({
  useSplitPane: () => ({
    containerRef: { current: null },
    splitPercent: 40,
    setSplitPercent: mockSetSplitPercent,
    handleSplitDrag: mockHandleSplitDrag,
  }),
}));
jest.mock('src/util/utils', () => ({ saveBufferedFile: (...args: unknown[]) => mockSaveBufferedFile(...args) }));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComplianceUserData } from 'src/hooks/compliance.hook';
import ComplianceUserScreen from 'src/screens/compliance-user.screen';

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10];
const SVG_WITH_SCRIPT = Array.from(
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.domain)</script></svg>'),
);

function dossier(overrides: Record<string, unknown> = {}): ComplianceUserData {
  return {
    userData: { id: 12, firstname: 'Ada', surname: 'Example' },
    permissions: {
      canRequestLimit: true,
      canPerformTransactionActions: true,
      viewRecommendation: true,
      viewKycFiles: true,
      viewKycLogs: true,
      viewIpLogs: true,
      viewSupportIssues: true,
    },
    transactions: [{}],
    users: [{}],
    kycSteps: [{}],
    kycLogs: [{}],
    bankDatas: [{}],
    virtualIbans: [{}],
    buyRoutes: [{}],
    sellRoutes: [{}],
    swapRoutes: [{}],
    refRewards: [{}],
    notifications: [{}],
    notes: [{}],
    bankTxs: [{}],
    cryptoInputs: [{}],
    kycFiles: [{}],
    ipLogs: [{}],
    supportIssues: [{}],
    ...overrides,
  } as unknown as ComplianceUserData;
}

async function renderDossier(data: ComplianceUserData = dossier()) {
  mockGetUserData.mockResolvedValue(data);
  const result = render(<ComplianceUserScreen />);
  await waitFor(() => expect(screen.getByTestId('user-data-panel')).toBeInTheDocument());
  return result;
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

interface DossierRequest {
  resolve: (value: ComplianceUserData) => void;
  reject: (reason?: unknown) => void;
}

describe('ComplianceUserScreen', () => {
  beforeAll(() => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: mockCreateObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: mockRevokeObjectURL });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateObjectURL.mockImplementation(() => 'blob:preview');
    mockRole = 'Compliance';
    mockUserDataId = '12';
  });

  it('shows the loading spinner while the dossier is pending', () => {
    mockGetUserData.mockReturnValue(new Promise(() => undefined));

    render(<ComplianceUserScreen />);

    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
  });

  it('hands the buy routes of the dossier to the transactions tab for the route change', async () => {
    await renderDossier(dossier({ buyRoutes: [{ id: 31 }, { id: 32 }] }));

    expect(screen.getByTestId('transactions-table')).toBeInTheDocument();
    expect(screen.getByTestId('buy-route-ids')).toHaveTextContent('31,32');
  });

  it('shows an error when the route has no customer id', async () => {
    mockUserDataId = undefined;

    render(<ComplianceUserScreen />);

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('No ID provided'));
    expect(mockGetUserData).not.toHaveBeenCalled();
  });

  it.each(['NaN', 'undefined', 'abc', '0', '-1', '1.5'])(
    'shows an invalid-id error and sends no request for the route id %p',
    async (routeId) => {
      mockUserDataId = routeId;

      render(<ComplianceUserScreen />);

      await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Invalid ID'));
      expect(mockGetUserData).not.toHaveBeenCalled();
      expect(screen.queryByTestId('user-data-panel')).not.toBeInTheDocument();
    },
  );

  it('drops the dossier and sends no request when the route id turns invalid', async () => {
    const { rerender } = await renderDossier();

    mockUserDataId = 'NaN';
    rerender(<ComplianceUserScreen />);

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Invalid ID'));
    expect(screen.queryByTestId('user-data-panel')).not.toBeInTheDocument();
    expect(mockGetUserData).toHaveBeenCalledTimes(1);
    expect(mockGetUserData).toHaveBeenCalledWith(12);
  });

  it.each([
    { failure: new Error('Dossier failed'), expectedMessage: 'Dossier failed' },
    { failure: 'failure', expectedMessage: 'Unknown error' },
  ])('shows a load failure without data', async ({ failure, expectedMessage }) => {
    mockGetUserData.mockRejectedValue(failure);

    render(<ComplianceUserScreen />);

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent(expectedMessage));
  });

  it('keeps the later dossier when account-access reloads resolve in reverse order', async () => {
    let resolveOlder!: (value: ComplianceUserData) => void;
    const olderRequest = new Promise<ComplianceUserData>((resolve) => {
      resolveOlder = resolve;
    });
    mockGetUserData
      .mockResolvedValueOnce(dossier())
      .mockReturnValueOnce(olderRequest)
      .mockResolvedValueOnce(dossier({ users: [{}, {}] }));

    render(<ComplianceUserScreen />);
    await waitFor(() => expect(screen.getByTestId('user-data-panel')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'refresh account access' }));
    fireEvent.click(screen.getByRole('button', { name: 'refresh account access' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Users (2)' })).toBeInTheDocument());

    await act(async () => {
      resolveOlder(dossier({ users: [{}, {}, {}] }));
    });

    expect(screen.getByRole('button', { name: 'Users (2)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Users (3)' })).not.toBeInTheDocument();
  });

  it('ignores an older account-access reload rejection after a newer success', async () => {
    let rejectOlder!: (reason?: unknown) => void;
    const olderRequest = new Promise<ComplianceUserData>((_resolve, reject) => {
      rejectOlder = reject;
    });
    mockGetUserData
      .mockResolvedValueOnce(dossier())
      .mockReturnValueOnce(olderRequest)
      .mockResolvedValueOnce(dossier({ users: [{}, {}] }));

    render(<ComplianceUserScreen />);
    await waitFor(() => expect(screen.getByTestId('user-data-panel')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'refresh account access' }));
    fireEvent.click(screen.getByRole('button', { name: 'refresh account access' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Users (2)' })).toBeInTheDocument());
    const rendersBeforeRejection = mockUserDataPanelRender.mock.calls.length;

    await act(async () => {
      rejectOlder(new Error('Older request failed'));
    });

    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(mockUserDataPanelRender).toHaveBeenCalledTimes(rendersBeforeRejection);
  });

  it.each([
    {
      name: 'is shown',
      shown: true,
      settleNewer: (newer: DossierRequest) => newer.resolve(dossier({ users: [{}, {}] })),
      expectNewer: () => {
        expect(screen.getByRole('button', { name: 'Users (2)' })).toBeInTheDocument();
        expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
      },
    },
    {
      name: 'fails',
      shown: false,
      settleNewer: (newer: DossierRequest) => newer.reject(new Error('Newer reload failed')),
      // A failed reload of the same customer keeps the dossier on the screen, not the superseded answer, and says so.
      expectNewer: () => {
        expect(screen.getByRole('button', { name: 'Users (1)' })).toBeInTheDocument();
        expect(screen.getByTestId('error-hint')).toHaveTextContent('Reload failed: Newer reload failed');
      },
    },
  ])(
    'settles a superseded transaction reload only once the newer reload $name, with its result',
    async ({ shown, settleNewer, expectNewer }) => {
      await renderDossier();
      const older = deferred<ComplianceUserData>();
      const newer = deferred<ComplianceUserData>();
      mockGetUserData.mockReset();
      mockGetUserData.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

      // Two stops reload the dossier one after the other; the first reload is superseded by the second.
      let olderResult: boolean | undefined;
      let newerResult: boolean | undefined;
      let olderReload: Promise<boolean> | undefined;
      let newerReload: Promise<boolean> | undefined;
      act(() => {
        olderReload = mockTransactionsTableProps.onStatusChanged();
      });
      act(() => {
        newerReload = mockTransactionsTableProps.onStatusChanged();
      });
      void olderReload?.then((result) => (olderResult = result));
      void newerReload?.then((result) => (newerResult = result));

      // The superseded reload answers first and shows nothing: it does not settle yet.
      await act(async () => {
        older.resolve(dossier({ users: [{}, {}, {}] }));
      });
      expect(olderResult).toBeUndefined();
      expect(screen.queryByRole('button', { name: 'Users (3)' })).not.toBeInTheDocument();

      await act(async () => {
        settleNewer(newer);
      });
      expect(newerResult).toBe(shown);
      expect(olderResult).toBe(shown);
      expectNewer();
    },
  );

  it('resolves the transactions reload callback with false for a failed reload, keeping the dossier with the failure, and with true for the next shown reload', async () => {
    await renderDossier();
    mockGetUserData.mockReset();
    mockGetUserData
      .mockRejectedValueOnce(new Error('Dossier reload failed'))
      .mockResolvedValueOnce(dossier({ users: [{}, {}] }));

    let failedReload: boolean | undefined;
    await act(async () => {
      failedReload = await mockTransactionsTableProps.onStatusChanged();
    });
    expect(failedReload).toBe(false);
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Reload failed: Dossier reload failed');
    expect(screen.getByTestId('transactions-table')).toBeInTheDocument();

    let nextReload: boolean | undefined;
    await act(async () => {
      nextReload = await mockTransactionsTableProps.onStatusChanged();
    });
    expect(nextReload).toBe(true);
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Users (2)' })).toBeInTheDocument();
  });

  it('keeps the reload marks of the transaction rows across a tab switch and clears the stale ones with a shown reload', async () => {
    await renderDossier();
    act(() => {
      mockTransactionsTableProps.reloadMarks.setStaleTxIds(new Set([7]));
      mockTransactionsTableProps.reloadMarks.setStopsInFlight(new Set([8]));
    });

    // Another tab unmounts the transactions table; coming back shows the same marks.
    fireEvent.click(screen.getByRole('button', { name: 'Users (1)' }));
    expect(screen.queryByTestId('transactions-table')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Transactions (1)' }));
    expect(screen.getByTestId('transactions-table')).toBeInTheDocument();
    expect([...mockTransactionsTableProps.reloadMarks.staleTxIds]).toEqual([7]);
    expect([...mockTransactionsTableProps.reloadMarks.stopsInFlight]).toEqual([8]);

    // A newly shown dossier is newer than the failed reload; the running stop keeps its mark.
    mockGetUserData.mockResolvedValueOnce(dossier());
    await act(async () => {
      await mockTransactionsTableProps.onStatusChanged();
    });
    expect(mockTransactionsTableProps.reloadMarks.staleTxIds.size).toBe(0);
    expect([...mockTransactionsTableProps.reloadMarks.stopsInFlight]).toEqual([8]);
  });

  it('does not show the old dossier of an account again when coming back to it, also when its new load fails', async () => {
    const { rerender } = await renderDossier();
    mockGetUserData.mockReset();
    // A reload of customer 12 fails: the older dossier stays, with the failure.
    mockGetUserData.mockRejectedValueOnce(new Error('Reload of 12 failed'));
    await act(async () => {
      await mockTransactionsTableProps.onStatusChanged();
    });
    expect(screen.getByTestId('transactions-table')).toBeInTheDocument();

    // Customer 13 opens and does not answer; back on 12 before it does.
    const customer13 = deferred<ComplianceUserData>();
    const customer12Again = deferred<ComplianceUserData>();
    mockGetUserData.mockReturnValueOnce(customer13.promise).mockReturnValueOnce(customer12Again.promise);
    mockUserDataId = '13';
    rerender(<ComplianceUserScreen />);
    mockUserDataId = '12';
    rerender(<ComplianceUserScreen />);
    await waitFor(() => expect(mockGetUserData).toHaveBeenLastCalledWith(12));

    // The old dossier of 12 is not shown again while its new load runs ...
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(screen.queryByTestId('transactions-table')).not.toBeInTheDocument();

    // ... nor after that load failed: the failure replaces it.
    await act(async () => {
      customer12Again.reject(new Error('Load of 12 failed'));
    });
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Load of 12 failed');
    expect(screen.queryByTestId('transactions-table')).not.toBeInTheDocument();

    // The answer of 13 arrives late and changes nothing.
    await act(async () => {
      customer13.resolve(dossier({ users: [{}, {}] }));
    });
    expect(screen.queryByTestId('transactions-table')).not.toBeInTheDocument();
  });

  it('resolves a transaction reload of the previous customer as not shown, so its rows stay marked', async () => {
    const { rerender } = await renderDossier();
    const reloadOfPreviousCustomer = mockTransactionsTableProps.onStatusChanged;
    mockGetUserData.mockReset();
    mockGetUserData.mockResolvedValue(dossier({ users: [{}, {}] }));

    mockUserDataId = '13';
    rerender(<ComplianceUserScreen />);
    expect(await screen.findByRole('button', { name: 'Users (2)' })).toBeInTheDocument();

    // A stop or route change of customer 12 ends while 13 is open and asks for its reload.
    let result: boolean | undefined;
    await act(async () => {
      result = await reloadOfPreviousCustomer();
    });
    expect(result).toBe(false);
    expect(mockGetUserData).toHaveBeenCalledTimes(1);
    expect(mockGetUserData).toHaveBeenCalledWith(13);
  });

  it('ignores a late transaction reload of the previous customer while the next one loads', async () => {
    const { rerender } = await renderDossier();
    const reloadOfPreviousCustomer = mockTransactionsTableProps.onStatusChanged;
    const nextCustomer = deferred<ComplianceUserData>();
    mockGetUserData.mockReset();
    mockGetUserData.mockReturnValueOnce(nextCustomer.promise).mockResolvedValue(dossier({ users: [{}, {}, {}] }));

    mockUserDataId = '13';
    rerender(<ComplianceUserScreen />);
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledWith(13));

    // The route change, stop or resume of customer 12 answers late and asks for its reload.
    act(() => {
      void reloadOfPreviousCustomer();
    });

    await act(async () => {
      nextCustomer.resolve(dossier({ users: [{}, {}] }));
    });

    expect(await screen.findByRole('button', { name: 'Users (2)' })).toBeInTheDocument();
    expect(mockGetUserData).toHaveBeenCalledTimes(1);
  });

  it('ignores a late transaction reload of the previous customer after the next one loaded', async () => {
    const { rerender } = await renderDossier();
    const reloadOfPreviousCustomer = mockTransactionsTableProps.onStatusChanged;
    mockGetUserData.mockReset();
    mockGetUserData.mockResolvedValue(dossier({ users: [{}, {}] }));

    mockUserDataId = '13';
    rerender(<ComplianceUserScreen />);
    expect(await screen.findByRole('button', { name: 'Users (2)' })).toBeInTheDocument();

    act(() => {
      void reloadOfPreviousCustomer();
    });

    expect(mockGetUserData).toHaveBeenCalledTimes(1);
    expect(mockGetUserData).toHaveBeenCalledWith(13);
    expect(screen.getByRole('button', { name: 'Users (2)' })).toBeInTheDocument();
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
  });

  it('shows the missing-id error if the route id disappears after data loaded', async () => {
    const { rerender } = await renderDossier();

    mockUserDataId = undefined;
    rerender(<ComplianceUserScreen />);

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('No ID provided'));
    expect(screen.queryByTestId('user-data-panel')).not.toBeInTheDocument();
  });

  it('drops the previous dossier while loading a new route id', async () => {
    const { rerender } = await renderDossier();
    mockGetUserData.mockReturnValue(new Promise(() => undefined));

    mockUserDataId = '13';
    rerender(<ComplianceUserScreen />);

    await waitFor(() => expect(screen.getByTestId('loading-spinner')).toBeInTheDocument());
    expect(screen.queryByTestId('user-data-panel')).not.toBeInTheDocument();
    expect(mockGetUserData).toHaveBeenLastCalledWith(13);
  });

  it('shows a new route id load failure instead of the previous dossier', async () => {
    const { rerender } = await renderDossier();
    mockGetUserData.mockRejectedValue(new Error('Dossier 13 failed'));

    mockUserDataId = '13';
    rerender(<ComplianceUserScreen />);

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Dossier 13 failed'));
    expect(screen.queryByTestId('user-data-panel')).not.toBeInTheDocument();
  });

  it('does not show the previous route id load failure while a new route id loads', async () => {
    mockGetUserData.mockRejectedValue(new Error('Dossier 12 failed'));
    const { rerender } = render(<ComplianceUserScreen />);
    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Dossier 12 failed'));
    mockGetUserData.mockReturnValue(new Promise(() => undefined));

    mockUserDataId = '13';
    rerender(<ComplianceUserScreen />);

    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(mockGetUserData).toHaveBeenLastCalledWith(13);
  });

  it('keeps the dossier visible while reloading the same route id', async () => {
    await renderDossier();
    mockGetUserData.mockReturnValue(new Promise(() => undefined));

    fireEvent.click(screen.getByRole('button', { name: 'refresh account access' }));

    expect(screen.getByTestId('user-data-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    expect(mockGetUserData).toHaveBeenLastCalledWith(12);
  });

  it('resets the preview, active tab, file error and expanded rows when the route id changes', async () => {
    mockGetKycFile
      .mockResolvedValueOnce({
        content: { type: 'Buffer', data: JPEG },
        contentType: 'image/jpeg',
      })
      .mockRejectedValueOnce(new Error('Preview failed'));
    const { rerender } = await renderDossier();

    fireEvent.click(screen.getByRole('button', { name: 'open file' }));
    await waitFor(() => expect(screen.getByText('selfie.jpg')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'open file' }));
    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Preview failed'));
    fireEvent.click(screen.getByRole('button', { name: 'expand bank tx' }));
    fireEvent.click(screen.getByRole('button', { name: /^Users \(/ }));

    mockUserDataId = '13';
    rerender(<ComplianceUserScreen />);

    await waitFor(() => expect(screen.getByTestId('transactions-table')).toBeInTheDocument());
    expect(screen.getByText('no preview')).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('expanded-values')).toHaveTextContent('-|-|-|-|-');
    expect(mockRevokeObjectURL).toHaveBeenCalledTimes(1);
    expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:preview');
  });

  it('keeps the preview, active tab and expanded rows during a same-id reload', async () => {
    mockGetKycFile.mockResolvedValue({
      content: { type: 'Buffer', data: JPEG },
      contentType: 'image/jpeg',
    });
    await renderDossier();

    fireEvent.click(screen.getByRole('button', { name: 'open file' }));
    await waitFor(() => expect(screen.getByText('selfie.jpg')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'expand bank tx' }));
    fireEvent.click(screen.getByRole('button', { name: /^Users \(/ }));
    fireEvent.click(screen.getByRole('button', { name: 'refresh account access' }));

    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('users-table')).toBeInTheDocument();
    expect(screen.getByText('selfie.jpg')).toBeInTheDocument();
    expect(mockRevokeObjectURL).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Transactions \(/ }));
    expect(screen.getByTestId('expanded-values')).toHaveTextContent('11|-|-|-|-');
  });

  it('renders the Support layout and reload callbacks without middle panels', async () => {
    mockRole = 'Support';
    const data = dossier({
      permissions: {
        canRequestLimit: false,
        canPerformTransactionActions: false,
        viewRecommendation: false,
        viewKycFiles: false,
        viewKycLogs: false,
        viewIpLogs: false,
        viewSupportIssues: true,
      },
      transactions: undefined,
      users: undefined,
      kycSteps: undefined,
      bankDatas: undefined,
      virtualIbans: undefined,
      buyRoutes: undefined,
      sellRoutes: undefined,
      swapRoutes: undefined,
      refRewards: undefined,
      notifications: undefined,
      notes: undefined,
    });

    await renderDossier(data);

    expect(screen.getByTestId('user-data-panel')).toHaveAttribute('data-wide', 'true');
    expect(screen.getByTestId('user-data-panel')).toHaveAttribute('data-copy-kyc', 'false');
    expect(screen.getByTestId('support-overview-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('recommendation-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('kyc-files-panel')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'KYC' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('icon-file')).not.toBeInTheDocument();
    expect(mockSetSplitPercent).toHaveBeenCalledWith(50);

    fireEvent.click(screen.getByRole('button', { name: 'refresh account access' }));
    fireEvent.click(screen.getByRole('button', { name: 'refresh limit request' }));
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(3));

    fireEvent.click(screen.getByRole('button', { name: 'create note' }));
    expect(mockNavigate).toHaveBeenCalledWith('/notes?userDataId=12&compose=1');
  });

  it('renders every permitted panel, tab, expansion handler and the splitter for Compliance', async () => {
    await renderDossier();

    expect(screen.getByTestId('user-data-panel')).toHaveAttribute('data-wide', 'false');
    expect(screen.getByTestId('user-data-panel')).toHaveAttribute('data-copy-kyc', 'true');
    expect(screen.getByTestId('recommendation-panel')).toBeInTheDocument();
    expect(screen.getByTestId('kyc-files-panel')).toBeInTheDocument();
    expect(screen.getByTestId('ip-logs-panel')).toBeInTheDocument();
    expect(screen.getByTestId('support-issues-panel')).toBeInTheDocument();
    expect(screen.getByTestId('file-preview-panel')).toBeInTheDocument();

    const splitter = document.querySelector('.cursor-col-resize') as HTMLElement;
    fireEvent.mouseDown(splitter);
    expect(mockHandleSplitDrag).toHaveBeenCalledTimes(1);

    expect(screen.getByTestId('expanded-values')).toHaveTextContent('-|-|-|-|-');
    fireEvent.click(screen.getByRole('button', { name: 'expand bank tx' }));
    expect(screen.getByTestId('expanded-values')).toHaveTextContent('11|-|-|-|-');
    fireEvent.click(screen.getByRole('button', { name: 'expand crypto input' }));
    expect(screen.getByTestId('expanded-values')).toHaveTextContent('-|22|-|-|-');
    fireEvent.click(screen.getByRole('button', { name: 'expand bank data' }));
    expect(screen.getByTestId('expanded-values')).toHaveTextContent('-|-|33|-|-');
    fireEvent.click(screen.getByRole('button', { name: 'expand fiat output' }));
    expect(screen.getByTestId('expanded-values')).toHaveTextContent('-|-|-|44|-');
    fireEvent.click(screen.getByRole('button', { name: 'expand transaction uid' }));
    expect(screen.getByTestId('expanded-values')).toHaveTextContent('-|-|-|-|tx-55');

    const tabs = [
      ['Users', 'users-table'],
      ['KYC Steps', 'kyc-steps-table'],
      ['KYC Log', 'kyc-logs-table'],
      ['Bank Data', 'bank-datas-table'],
      ['Virtual IBANs', 'virtual-ibans-table'],
      ['Buy Routes', 'buy-routes-table'],
      ['Sell Routes', 'sell-routes-table'],
      ['Swap Routes', 'swap-routes-table'],
      ['Ref Rewards', 'ref-rewards-table'],
      ['Notifications', 'notifications-table'],
      ['Notes', 'notes-tab'],
    ];
    for (const [label, testId] of tabs) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label} \\(`) }));
      expect(screen.getByTestId(testId)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole('button', { name: 'refresh notes' }));
    fireEvent.click(screen.getByRole('button', { name: /^Transactions \(/ }));
    fireEvent.click(screen.getByRole('button', { name: 'refresh transactions' }));
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(3));
  });

  it('allows Admin to copy KYC links through the first role branch', async () => {
    mockRole = 'Admin';

    await renderDossier(
      dossier({
        kycLogs: undefined,
        kycFiles: undefined,
        ipLogs: undefined,
        supportIssues: undefined,
        notes: undefined,
      }),
    );

    expect(screen.getByTestId('user-data-panel')).toHaveAttribute('data-copy-kyc', 'true');
    expect(screen.getByTestId('recommendation-panel')).toBeInTheDocument();
    expect(screen.getByTestId('file-preview-panel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'KYC Log (0)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'KYC Log (0)' }));
    expect(screen.getByTestId('kyc-logs-table')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Notes (0)' }));
    expect(screen.getByTestId('notes-tab')).toBeInTheDocument();
  });

  it.each([
    [true, true],
    [false, false],
    [undefined, false],
    ['false', false],
  ])('permits transaction actions only when the API says exactly true (%p)', async (permission, isPermitted) => {
    const { permissions } = dossier();

    await renderDossier(dossier({ permissions: { ...permissions, canPerformTransactionActions: permission } }));

    expect(mockTransactionsTableProps.canPerformActions).toBe(isPermitted);
  });

  it('hides the right side when Compliance has no KYC-file permission', async () => {
    const data = dossier({
      permissions: {
        canRequestLimit: false,
        canPerformTransactionActions: false,
        viewRecommendation: false,
        viewKycFiles: false,
        viewKycLogs: false,
        viewIpLogs: false,
        viewSupportIssues: false,
      },
    });

    const { container } = await renderDossier(data);

    expect(container.querySelector('.cursor-col-resize')).not.toBeInTheDocument();
    expect(screen.queryByTestId('file-preview-panel')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^KYC Log \(/ })).not.toBeInTheDocument();
  });

  it('opens the KYC review of the customer', async () => {
    await renderDossier();

    fireEvent.click(screen.getByRole('button', { name: 'KYC' }));

    expect(mockNavigate).toHaveBeenCalledWith('/compliance/user/12/kyc');
  });

  it('downloads the customer files and shows the progress', async () => {
    const download = deferred<void>();
    mockDownloadUserFiles.mockReturnValueOnce(download.promise);
    await renderDossier();

    fireEvent.click(screen.getByTestId('icon-file'));

    expect(mockDownloadUserFiles).toHaveBeenCalledWith([12]);
    expect(screen.getByTestId('icon-file')).toHaveAttribute('data-loading', 'true');
    await act(async () => download.resolve());
    expect(screen.getByTestId('icon-file')).toHaveAttribute('data-loading', 'false');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it.each([
    { failure: new Error('Zip failed'), expectedMessage: 'Zip failed' },
    { failure: 'failure', expectedMessage: 'Error downloading files' },
  ])('shows a failed files download until the next one starts', async ({ failure, expectedMessage }) => {
    mockDownloadUserFiles.mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined);
    await renderDossier();

    fireEvent.click(screen.getByTestId('icon-file'));
    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent(expectedMessage));
    expect(screen.getByTestId('user-data-panel')).toBeInTheDocument();
    expect(screen.getByTestId('icon-file')).toHaveAttribute('data-loading', 'false');

    fireEvent.click(screen.getByTestId('icon-file'));
    await waitFor(() => expect(screen.getByTestId('icon-file')).toHaveAttribute('data-loading', 'false'));
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('keeps the download state of one customer away from the next one', async () => {
    const download12 = deferred<void>();
    const download13 = deferred<void>();
    mockDownloadUserFiles.mockReturnValueOnce(download12.promise).mockReturnValueOnce(download13.promise);
    const { rerender } = await renderDossier();
    fireEvent.click(screen.getByTestId('icon-file'));

    mockUserDataId = '13';
    rerender(<ComplianceUserScreen />);
    await waitFor(() => expect(screen.getByTestId('icon-file')).toHaveAttribute('data-loading', 'false'));
    fireEvent.click(screen.getByTestId('icon-file'));
    expect(mockDownloadUserFiles).toHaveBeenLastCalledWith([13]);

    await act(async () => download12.reject(new Error('Zip 12 failed')));
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('icon-file')).toHaveAttribute('data-loading', 'true');

    await act(async () => download13.resolve());
    expect(screen.getByTestId('icon-file')).toHaveAttribute('data-loading', 'false');
  });

  it('keeps the failed download of each customer when the older one fails last', async () => {
    const download12 = deferred<void>();
    const download13 = deferred<void>();
    mockDownloadUserFiles.mockReturnValueOnce(download12.promise).mockReturnValueOnce(download13.promise);
    const { rerender } = await renderDossier();
    fireEvent.click(screen.getByTestId('icon-file'));

    mockUserDataId = '13';
    rerender(<ComplianceUserScreen />);
    await waitFor(() => expect(screen.getByTestId('icon-file')).toHaveAttribute('data-loading', 'false'));
    fireEvent.click(screen.getByTestId('icon-file'));
    await act(async () => download13.reject(new Error('Zip 13 failed')));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Zip 13 failed');

    // customer 12 is still loading, also while customer 13 is shown
    mockUserDataId = '12';
    rerender(<ComplianceUserScreen />);
    await waitFor(() => expect(screen.getByTestId('icon-file')).toHaveAttribute('data-loading', 'true'));
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    mockUserDataId = '13';
    rerender(<ComplianceUserScreen />);
    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Zip 13 failed'));

    await act(async () => download12.reject(new Error('Zip 12 failed')));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Zip 13 failed');

    mockUserDataId = '12';
    rerender(<ComplianceUserScreen />);
    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Zip 12 failed'));
  });

  it('shows only the outcome of the newest download of a customer', async () => {
    const older = deferred<void>();
    const newer = deferred<void>();
    mockDownloadUserFiles.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    await renderDossier();
    fireEvent.click(screen.getByTestId('icon-file'));
    fireEvent.click(screen.getByTestId('icon-file'));

    await act(async () => older.reject(new Error('Older zip failed')));
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('icon-file')).toHaveAttribute('data-loading', 'true');

    await act(async () => newer.resolve());
    expect(screen.getByTestId('icon-file')).toHaveAttribute('data-loading', 'false');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('shows a failed reload above the dossier that stays open', async () => {
    await renderDossier();
    mockGetUserData.mockRejectedValueOnce(new Error('Reload failed'));

    fireEvent.click(screen.getByRole('button', { name: 'refresh account access' }));

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Reload failed'));
    expect(screen.getByTestId('user-data-panel')).toBeInTheDocument();
  });

  it('opens, downloads, closes and revokes a valid file preview', async () => {
    const viewContent = { type: 'Buffer', data: JPEG };
    const downloadContent = { type: 'Buffer', data: [4, 5, 6] };
    mockGetKycFile
      .mockResolvedValueOnce({ content: viewContent, contentType: 'image/jpeg' })
      .mockResolvedValueOnce({ content: downloadContent, contentType: 'image/jpeg' });
    const { unmount } = await renderDossier();

    fireEvent.click(screen.getByRole('button', { name: 'open file' }));
    await waitFor(() => expect(screen.getByText('selfie.jpg')).toBeInTheDocument());
    expect(mockCreateObjectURL).toHaveBeenCalledWith(expect.any(Blob));

    fireEvent.click(screen.getByRole('button', { name: 'download preview' }));
    await waitFor(() => expect(mockSaveBufferedFile).toHaveBeenCalledWith(downloadContent, 'image/jpeg', 'selfie.jpg'));

    unmount();
    expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:preview');
  });

  it('closes a displayed file preview', async () => {
    mockGetKycFile.mockResolvedValue({
      content: { type: 'Buffer', data: JPEG },
      contentType: 'image/jpeg',
    });
    await renderDossier();

    fireEvent.click(screen.getByRole('button', { name: 'open file' }));
    await waitFor(() => expect(screen.getByText('selfie.jpg')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'close preview' }));

    await waitFor(() => expect(screen.getByText('no preview')).toBeInTheDocument());
    expect(mockRevokeObjectURL).toHaveBeenCalledTimes(1);
    expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:preview');
  });

  it.each([
    [undefined, 'missing content'],
    [{ type: 'Text', data: [1] }, 'wrong content type'],
    [{ type: 'Buffer', data: 'not-an-array' }, 'wrong data shape'],
  ])('rejects an invalid file preview: %s', async (content) => {
    mockGetKycFile.mockResolvedValue({ content, contentType: 'image/jpeg' });
    await renderDossier();
    const rendersBeforeOpen = mockUserDataPanelRender.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'open file' }));

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Invalid file type'));
    expect(mockUserDataPanelRender.mock.calls.length).toBeGreaterThan(rendersBeforeOpen);
    expect(screen.getByTestId('user-data-panel')).toBeInTheDocument();
    expect(mockGetKycFile).toHaveBeenCalledWith('file-1', 'View');
    expect(mockCreateObjectURL).not.toHaveBeenCalled();
    expect(screen.getByText('no preview')).toBeInTheDocument();
  });

  it.each([
    { failure: new Error('Preview failed'), expectedMessage: 'Preview failed' },
    { failure: 'failure', expectedMessage: 'Error loading file' },
  ])('handles a thrown file-preview error', async ({ failure, expectedMessage }) => {
    mockGetKycFile.mockRejectedValue(failure);
    await renderDossier();

    fireEvent.click(screen.getByRole('button', { name: 'open file' }));

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent(expectedMessage));
    expect(screen.getByTestId('user-data-panel')).toBeInTheDocument();
    expect(mockGetKycFile).toHaveBeenCalledWith('file-1', 'View');
    expect(screen.getByText('no preview')).toBeInTheDocument();
  });

  it('clears a file error after the next successful preview', async () => {
    mockGetKycFile
      .mockRejectedValueOnce(new Error('Preview failed'))
      .mockResolvedValueOnce({ content: { type: 'Buffer', data: JPEG }, contentType: 'image/jpeg' });
    await renderDossier();

    fireEvent.click(screen.getByRole('button', { name: 'open file' }));
    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Preview failed'));
    fireEvent.click(screen.getByRole('button', { name: 'open file' }));

    await waitFor(() => expect(screen.getByText('selfie.jpg')).toBeInTheDocument());
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('user-data-panel')).toBeInTheDocument();
  });

  describe('SEC-073: customer file content decides the preview, not the declared type', () => {
    // Compared by type: a failing diff of jsdom Blob objects crashes Jest's matcher output
    function createdBlobTypes(): string[] {
      return mockCreateObjectURL.mock.calls.map(([blob]) => (blob as Blob).type);
    }

    it.each(['image/svg+xml', 'image/png', 'text/html', ''])(
      'creates no blob URL for an SVG with script declared as "%s"',
      async (contentType) => {
        mockGetKycFile.mockResolvedValueOnce({ content: { type: 'Buffer', data: SVG_WITH_SCRIPT }, contentType });
        await renderDossier();

        fireEvent.click(screen.getByRole('button', { name: 'open file' }));

        await waitFor(() =>
          expect(screen.getByTestId('preview-source')).toHaveTextContent('no url|application/octet-stream'),
        );
        expect(createdBlobTypes()).toEqual([]);
      },
    );

    it('downloads an SVG through a second API fetch instead of showing it', async () => {
      const downloadContent = { type: 'Buffer', data: SVG_WITH_SCRIPT };
      mockGetKycFile
        .mockResolvedValueOnce({ content: { type: 'Buffer', data: SVG_WITH_SCRIPT }, contentType: 'image/svg+xml' })
        .mockResolvedValueOnce({ content: downloadContent, contentType: 'image/svg+xml' });
      const { unmount } = await renderDossier();

      fireEvent.click(screen.getByRole('button', { name: 'open file' }));
      await waitFor(() => expect(screen.getByTestId('preview-source')).toHaveTextContent('no url'));
      fireEvent.click(screen.getByRole('button', { name: 'download preview' }));

      await waitFor(() =>
        expect(mockSaveBufferedFile).toHaveBeenCalledWith(downloadContent, 'image/svg+xml', 'selfie.jpg'),
      );
      unmount();
      expect(mockRevokeObjectURL).not.toHaveBeenCalled();
    });

    it('shows a real JPEG with its sniffed type even when the declared type is SVG', async () => {
      mockGetKycFile.mockResolvedValueOnce({ content: { type: 'Buffer', data: JPEG }, contentType: 'image/svg+xml' });
      await renderDossier();

      fireEvent.click(screen.getByRole('button', { name: 'open file' }));

      await waitFor(() => expect(screen.getByTestId('preview-source')).toHaveTextContent('blob:preview|image/jpeg'));
      expect(createdBlobTypes()).toEqual(['image/jpeg']);
    });
  });

  it('does not download when no preview uid exists', async () => {
    await renderDossier();

    fireEvent.click(screen.getByRole('button', { name: 'download preview' }));

    expect(mockGetKycFile).not.toHaveBeenCalled();
    expect(mockSaveBufferedFile).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 'missing content'],
    [{ type: 'Text', data: [1] }, 'wrong content type'],
    [{ type: 'Buffer', data: 'not-an-array' }, 'wrong data shape'],
  ])('rejects an invalid download: %s', async (downloadContent) => {
    mockGetKycFile
      .mockResolvedValueOnce({ content: { type: 'Buffer', data: JPEG }, contentType: 'image/jpeg' })
      .mockResolvedValueOnce({ content: downloadContent, contentType: 'image/jpeg' });
    await renderDossier();

    fireEvent.click(screen.getByRole('button', { name: 'open file' }));
    await waitFor(() => expect(screen.getByText('selfie.jpg')).toBeInTheDocument());
    const rendersBeforeDownload = mockUserDataPanelRender.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'download preview' }));

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Invalid file type'));
    expect(mockUserDataPanelRender.mock.calls.length).toBeGreaterThan(rendersBeforeDownload);
    expect(screen.getByTestId('user-data-panel')).toBeInTheDocument();
    expect(mockGetKycFile).toHaveBeenCalledWith('file-1', 'Download');
    expect(mockSaveBufferedFile).not.toHaveBeenCalled();
  });

  it.each([
    { failure: new Error('Download failed'), expectedMessage: 'Download failed' },
    { failure: 'failure', expectedMessage: 'Error downloading file' },
  ])('handles a thrown download error', async ({ failure, expectedMessage }) => {
    mockGetKycFile
      .mockResolvedValueOnce({ content: { type: 'Buffer', data: JPEG }, contentType: 'image/jpeg' })
      .mockRejectedValueOnce(failure);
    await renderDossier();

    fireEvent.click(screen.getByRole('button', { name: 'open file' }));
    await waitFor(() => expect(screen.getByText('selfie.jpg')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'download preview' }));

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent(expectedMessage));
    expect(screen.getByTestId('user-data-panel')).toBeInTheDocument();
    expect(mockGetKycFile).toHaveBeenCalledWith('file-1', 'Download');
    expect(mockSaveBufferedFile).not.toHaveBeenCalled();
  });

  it('clears a file error after the next successful download', async () => {
    const downloadContent = { type: 'Buffer', data: [2] };
    mockGetKycFile
      .mockResolvedValueOnce({ content: { type: 'Buffer', data: JPEG }, contentType: 'image/jpeg' })
      .mockRejectedValueOnce(new Error('Download failed'))
      .mockResolvedValueOnce({ content: downloadContent, contentType: 'image/jpeg' });
    await renderDossier();

    fireEvent.click(screen.getByRole('button', { name: 'open file' }));
    await waitFor(() => expect(screen.getByText('selfie.jpg')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'download preview' }));
    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Download failed'));
    fireEvent.click(screen.getByRole('button', { name: 'download preview' }));

    await waitFor(() => expect(mockSaveBufferedFile).toHaveBeenCalledWith(downloadContent, 'image/jpeg', 'selfie.jpg'));
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('user-data-panel')).toBeInTheDocument();
  });

  describe('stale file requests', () => {
    const fileResponse = (byte: number, contentType = 'image/png') => ({
      content: { type: 'Buffer' as const, data: [...JPEG, byte] },
      contentType,
    });

    it('keeps the new customer preview when the previous customer file resolves late', async () => {
      const customer12File = deferred<ReturnType<typeof fileResponse>>();
      mockGetKycFile.mockReturnValueOnce(customer12File.promise).mockResolvedValueOnce(fileResponse(13));
      mockCreateObjectURL.mockReturnValueOnce('blob:13');
      const { rerender } = await renderDossier();

      fireEvent.click(screen.getByRole('button', { name: 'open file' }));
      mockUserDataId = '13';
      rerender(<ComplianceUserScreen />);
      await waitFor(() => expect(screen.getByRole('button', { name: 'open file' })).toBeInTheDocument());

      fireEvent.click(screen.getByRole('button', { name: 'open file' }));
      await waitFor(() => expect(mockCreateObjectURL).toHaveBeenCalledTimes(1));

      await act(async () => {
        customer12File.resolve(fileResponse(12));
        await customer12File.promise;
      });

      expect(mockCreateObjectURL).toHaveBeenCalledTimes(1);
      expect(screen.getByText('selfie.jpg')).toBeInTheDocument();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it('keeps the newer preview when two file clicks resolve out of order', async () => {
      const olderFile = deferred<ReturnType<typeof fileResponse>>();
      const newerFile = deferred<ReturnType<typeof fileResponse>>();
      mockGetKycFile.mockReturnValueOnce(olderFile.promise).mockReturnValueOnce(newerFile.promise);
      mockCreateObjectURL.mockReturnValueOnce('blob:newer');
      await renderDossier();

      fireEvent.click(screen.getByRole('button', { name: 'open file' }));
      fireEvent.click(screen.getByRole('button', { name: 'open file' }));

      await act(async () => {
        newerFile.resolve(fileResponse(2));
        await newerFile.promise;
      });
      await waitFor(() => expect(mockCreateObjectURL).toHaveBeenCalledTimes(1));

      await act(async () => {
        olderFile.resolve(fileResponse(1));
        await olderFile.promise;
      });

      expect(mockCreateObjectURL).toHaveBeenCalledTimes(1);
      expect(screen.getByText('selfie.jpg')).toBeInTheDocument();
      expect(mockRevokeObjectURL).not.toHaveBeenCalledWith('blob:newer');
    });

    it('ignores a late rejection from an older file click', async () => {
      const olderFile = deferred<ReturnType<typeof fileResponse>>();
      mockGetKycFile.mockReturnValueOnce(olderFile.promise).mockResolvedValueOnce(fileResponse(2));
      mockCreateObjectURL.mockReturnValueOnce('blob:newer');
      await renderDossier();

      fireEvent.click(screen.getByRole('button', { name: 'open file' }));
      fireEvent.click(screen.getByRole('button', { name: 'open file' }));
      await waitFor(() => expect(mockCreateObjectURL).toHaveBeenCalledTimes(1));

      await act(async () => {
        olderFile.reject(new Error('stale file failure'));
        await expect(olderFile.promise).rejects.toThrow('stale file failure');
      });

      expect(mockCreateObjectURL).toHaveBeenCalledTimes(1);
      expect(screen.getByText('selfie.jpg')).toBeInTheDocument();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it('ignores stale download success and rejection', async () => {
      const staleDownload = deferred<ReturnType<typeof fileResponse>>();
      const staleRejectedDownload = deferred<ReturnType<typeof fileResponse>>();
      mockGetKycFile
        .mockResolvedValueOnce(fileResponse(1))
        .mockReturnValueOnce(staleDownload.promise)
        .mockResolvedValueOnce(fileResponse(2))
        .mockReturnValueOnce(staleRejectedDownload.promise);
      mockCreateObjectURL.mockReturnValueOnce('blob:12').mockReturnValueOnce('blob:newer');
      const { rerender } = await renderDossier();

      fireEvent.click(screen.getByRole('button', { name: 'open file' }));
      await waitFor(() => expect(screen.getByText('selfie.jpg')).toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: 'download preview' }));
      fireEvent.click(screen.getByRole('button', { name: 'open file' }));
      await waitFor(() => expect(mockCreateObjectURL).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:12'));
      expect(screen.getByText('selfie.jpg')).toBeInTheDocument();
      expect(mockRevokeObjectURL).not.toHaveBeenCalledWith('blob:newer');

      await act(async () => {
        staleDownload.resolve(fileResponse(3));
        await staleDownload.promise;
      });
      expect(mockSaveBufferedFile).not.toHaveBeenCalled();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'download preview' }));
      mockUserDataId = '13';
      rerender(<ComplianceUserScreen />);
      await waitFor(() => expect(screen.getByText('no preview')).toBeInTheDocument());

      await act(async () => {
        staleRejectedDownload.reject(new Error('stale download failure'));
        await expect(staleRejectedDownload.promise).rejects.toThrow('stale download failure');
      });

      expect(mockSaveBufferedFile).not.toHaveBeenCalled();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });
  });
});
