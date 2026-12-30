import {
  IconColor,
  IconSize,
  IconVariant,
  SpinnerSize,
  StyledIconButton,
  StyledLoadingSpinner,
} from '@dfx.swiss/react-components';
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  BankDatasTable,
  BuyRoutesTable,
  KycLogsTable,
  KycStepsTable,
  NotificationsTable,
  RefRewardsTable,
  SellRoutesTable,
  SwapRoutesTable,
  UsersTable,
  VirtualIbansTable,
} from 'src/components/compliance/detail-tabs';
import { FilePreviewPanel } from 'src/components/compliance/file-preview-panel';
import { IpLogsPanel } from 'src/components/compliance/ip-logs-panel';
import { KycFilesPanel } from 'src/components/compliance/kyc-files-panel';
import { NotesTab } from 'src/components/compliance/notes-tab';
import { RecommendationPanel } from 'src/components/compliance/recommendation-panel';
import { SupportIssuesPanel } from 'src/components/compliance/support-issues-panel';
import { SupportUserOverviewPanel } from 'src/components/compliance/support-user-overview-panel';
import { TransactionsTable } from 'src/components/compliance/transactions-tab';
import { UserDataPanel } from 'src/components/compliance/user-data-panel';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useTransactionDetails } from 'src/hooks/compliance-transaction-details.hook';
import { ComplianceUserData, KycFile, useCompliance } from 'src/hooks/compliance.hook';
import { useSupportDashboardGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useSplitPane } from 'src/hooks/split-pane.hook';
import { useTransactionReloadMarks } from 'src/hooks/transaction-reload-marks.hook';
import { createFilePreview, FilePreviewSource } from 'src/util/safe-file-preview';
import { INVALID_USER_DATA_ID, parseUserDataId } from 'src/util/user-data-id';
import { staffAccountPermissions } from 'src/util/staff-action-capability.util';
import { saveBufferedFile } from 'src/util/utils';

// The layout of a session that sees the account's support issues but not its KYC files (Support): the account data
// takes the width and the right pane shows the support overview. Decided from the read permissions the API returns.
function isSupportLayout(permissions: { viewKycFiles: boolean; viewSupportIssues: boolean } | undefined): boolean {
  return permissions !== undefined && !permissions.viewKycFiles && permissions.viewSupportIssues;
}

type TabType =
  | 'transactions'
  | 'users'
  | 'kycSteps'
  | 'kycLogs'
  | 'bankDatas'
  | 'buyRoutes'
  | 'sellRoutes'
  | 'swapRoutes'
  | 'virtualIbans'
  | 'refRewards'
  | 'notifications'
  | 'notes';

interface TabConfig {
  id: TabType;
  label: string;
  count: number;
}

export default function ComplianceUserScreen(): JSX.Element {
  useSupportDashboardGuard();

  const { translate } = useSettingsContext();
  const { id: userDataId } = useParams();
  const { getUserData, getKycFile, downloadUserFiles } = useCompliance();
  const navigate = useNavigate();

  // Errors are kept with the route id they occurred for, like the dossier below.
  const [failure, setFailure] = useState<{ userDataId?: string; message: string }>();
  // The dossier is kept with the route id it was requested for and only shown while that id is open.
  const [loaded, setLoaded] = useState<{ userDataId: string; data: ComplianceUserData }>();
  // Raised every time a load shows a dossier.
  const [shownDossiers, setShownDossiers] = useState(0);
  const [preview, setPreview] = useState<FilePreviewSource & { userDataId?: string; name: string; uid?: string }>();
  const [fileFailure, setFileFailure] = useState<{ userDataId?: string; message: string }>();
  // The newest files download of each account by its route id: its outcome never touches the one of another account.
  const [downloads, setDownloads] = useState<Record<string, { attempt: number; isLoading: boolean; error?: string }>>(
    {},
  );
  const [activeTab, setActiveTab] = useState<TabType>('transactions');
  const [expandedBankTxId, setExpandedBankTxId] = useState<number>();
  const [expandedCryptoInputId, setExpandedCryptoInputId] = useState<number>();
  const [expandedBankDataId, setExpandedBankDataId] = useState<number>();
  const [expandedFiatOutputId, setExpandedFiatOutputId] = useState<number>();
  const [expandedTxUid, setExpandedTxUid] = useState<string>();
  const latestRequestRef = useRef<number>(0);
  // The newest dossier load; a superseded load settles with it.
  const latestLoadRef = useRef<Promise<boolean>>(Promise.resolve(false));
  // The account this screen shows; every account switch changes it.
  const currentUserDataIdRef = useRef(userDataId);
  const latestFileRequestRef = useRef<number>(0);
  const latestDownloadRef = useRef<number>(0);
  const { containerRef, splitPercent, setSplitPercent, handleSplitDrag } = useSplitPane();
  const visiblePreview = preview && preview.userDataId === userDataId ? preview : undefined;
  const fileError = fileFailure && fileFailure.userDataId === userDataId ? fileFailure.message : undefined;

  function handleExpandBankTx(id: number | undefined): void {
    setExpandedBankTxId(id);
    setExpandedCryptoInputId(undefined);
    setExpandedBankDataId(undefined);
    setExpandedFiatOutputId(undefined);
    setExpandedTxUid(undefined);
  }

  function handleExpandCryptoInput(id: number | undefined): void {
    setExpandedCryptoInputId(id);
    setExpandedBankTxId(undefined);
    setExpandedBankDataId(undefined);
    setExpandedFiatOutputId(undefined);
    setExpandedTxUid(undefined);
  }

  function handleExpandFiatOutput(id: number | undefined): void {
    setExpandedFiatOutputId(id);
    setExpandedBankTxId(undefined);
    setExpandedCryptoInputId(undefined);
    setExpandedBankDataId(undefined);
    setExpandedTxUid(undefined);
  }

  function handleExpandBankData(id: number | undefined): void {
    setExpandedBankDataId(id);
    setExpandedBankTxId(undefined);
    setExpandedCryptoInputId(undefined);
    setExpandedFiatOutputId(undefined);
    setExpandedTxUid(undefined);
  }

  function handleExpandTxUid(uid: string | undefined): void {
    setExpandedTxUid(uid);
    setExpandedBankTxId(undefined);
    setExpandedCryptoInputId(undefined);
    setExpandedBankDataId(undefined);
    setExpandedFiatOutputId(undefined);
  }

  async function openFile(file: KycFile): Promise<void> {
    const request = ++latestFileRequestRef.current;
    try {
      const { content } = await getKycFile(file.uid, 'View');
      // Ignore file responses that a newer click or another customer has superseded.
      if (request !== latestFileRequestRef.current) return;
      if (!content || content.type !== 'Buffer' || !Array.isArray(content.data)) {
        setFileFailure({ userDataId, message: 'Invalid file type' });
        return;
      }

      setFileFailure(undefined);
      setPreview({ userDataId, ...createFilePreview(content.data), name: file.name, uid: file.uid });
    } catch (e: unknown) {
      if (request !== latestFileRequestRef.current) return;
      setFileFailure({ userDataId, message: e instanceof Error ? e.message : 'Error loading file' });
    }
  }

  async function downloadPreview(): Promise<void> {
    if (!visiblePreview?.uid) return;
    const request = ++latestFileRequestRef.current;
    try {
      const { content, contentType } = await getKycFile(visiblePreview.uid, 'Download');
      if (request !== latestFileRequestRef.current) return;
      if (!content || content.type !== 'Buffer' || !Array.isArray(content.data)) {
        setFileFailure({ userDataId, message: 'Invalid file type' });
        return;
      }
      saveBufferedFile(content, contentType, visiblePreview.name);
      setFileFailure(undefined);
    } catch (e: unknown) {
      if (request !== latestFileRequestRef.current) return;
      setFileFailure({ userDataId, message: e instanceof Error ? e.message : 'Error downloading file' });
    }
  }

  // Settles once the newest load is shown (true) or failed (false), so a caller can wait for the reloaded dossier and
  // knows whether the dossier on the screen is newer than its action.
  const loadData = useCallback((): Promise<boolean> => {
    // A reload asked for by the screen of a previous account (for example after the late answer of a route change,
    // stop or resume of that account) has no effect: it would drop the current account's load and show the old one.
    // It shows nothing, so it resolves as not shown and its caller keeps its rows marked.
    if (userDataId !== currentUserDataIdRef.current) return Promise.resolve(false);
    const request = ++latestRequestRef.current;
    const isNewest = (): boolean => request === latestRequestRef.current;
    setFailure(undefined);
    if (!userDataId) {
      latestLoadRef.current = Promise.resolve(false);
      setFailure({ userDataId, message: 'No ID provided' });
      return latestLoadRef.current;
    }
    const id = parseUserDataId(userDataId);
    if (id === undefined) {
      latestLoadRef.current = Promise.resolve(false);
      setFailure({ userDataId, message: INVALID_USER_DATA_ID });
      return latestLoadRef.current;
    }
    const load: Promise<boolean> = getUserData(id)
      .then((response) => {
        if (isNewest()) {
          setLoaded({ userDataId, data: response });
          setShownDossiers((count) => count + 1);
        }
        return true;
      })
      .catch((e: unknown) => {
        if (isNewest()) setFailure({ userDataId, message: e instanceof Error ? e.message : 'Unknown error' });
        return false;
      })
      // A superseded load shows nothing: it settles only with the newest load, so that its caller does not take the
      // dossier on the screen for its own reload.
      .then((shown) => (isNewest() ? shown : latestLoadRef.current));
    latestLoadRef.current = load;
    return load;
  }, [userDataId, getUserData]);

  function downloadFiles(id: string): void {
    const attempt = ++latestDownloadRef.current;
    const finish = (error?: string): void =>
      setDownloads((current) =>
        current[id]?.attempt === attempt ? { ...current, [id]: { attempt, isLoading: false, error } } : current,
      );

    setDownloads((current) => ({ ...current, [id]: { attempt, isLoading: true } }));
    downloadUserFiles([+id])
      .then(() => finish())
      .catch((e: unknown) => finish(e instanceof Error ? e.message : 'Error downloading files'));
  }

  // Runs before the load below, so the load of a new account is not taken for a previous account's reload.
  useEffect(() => {
    currentUserDataIdRef.current = userDataId;
  }, [userDataId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    // The dossier of another account is never shown again: coming back to an account waits for its new load.
    setLoaded(undefined);
    setPreview(undefined);
    setFileFailure(undefined);
    setActiveTab('transactions');
    setExpandedBankTxId(undefined);
    setExpandedCryptoInputId(undefined);
    setExpandedBankDataId(undefined);
    setExpandedFiatOutputId(undefined);
    setExpandedTxUid(undefined);
    latestFileRequestRef.current++;
  }, [userDataId]);

  useEffect(() => {
    return () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    };
  }, [preview]);

  const supportLayout = isSupportLayout(
    loaded && loaded.userDataId === userDataId ? loaded.data.permissions : undefined,
  );

  useEffect(() => {
    if (supportLayout) setSplitPercent(50);
  }, [supportLayout]);

  useLayoutOptions({
    title: translate('screens/compliance', 'User Data'),
    backButton: true,
    noMaxWidth: true,
    textStart: true,
  });

  const data = loaded && loaded.userDataId === userDataId ? loaded.data : undefined;
  const error = failure && failure.userDataId === userDataId ? failure.message : undefined;
  const download = userDataId ? downloads[userDataId] : undefined;
  // Kept here, not in the transactions tab: the tab unmounts when another tab opens, the reloads it waits for do not.
  // Stale marks are cleared only when a load shows a newer dossier.
  const transactionReloadMarks = useTransactionReloadMarks(shownDossiers);
  // Kept here for the same reason: the expanded row (expandedTxUid) stays expanded and must keep its details.
  const transactionDetails = useTransactionDetails(userDataId);

  if (error && !data) return <ErrorHint message={error} />;
  if (!data || !userDataId) return <StyledLoadingSpinner size={SpinnerSize.LG} />;

  const numericUserDataId = +userDataId;
  const isSupport = isSupportLayout(data.permissions);
  // The API's read permissions decide it: who may see the KYC files (Compliance and above) may copy the KYC links.
  const canCopyKycLinks = data.permissions.viewKycFiles;
  const showRightPanel = data.permissions.viewKycFiles || isSupport;

  const tabs: TabConfig[] = [
    { id: 'transactions', label: 'Transactions', count: data.transactions?.length || 0 },
    { id: 'users', label: 'Users', count: data.users?.length || 0 },
    { id: 'kycSteps', label: 'KYC Steps', count: data.kycSteps?.length || 0 },
    ...(data.permissions.viewKycLogs
      ? [{ id: 'kycLogs' as TabType, label: 'KYC Log', count: data.kycLogs?.length ?? 0 }]
      : []),
    { id: 'bankDatas', label: 'Bank Data', count: data.bankDatas?.length || 0 },
    { id: 'virtualIbans', label: 'Virtual IBANs', count: data.virtualIbans?.length || 0 },
    { id: 'buyRoutes', label: 'Buy Routes', count: data.buyRoutes?.length || 0 },
    { id: 'sellRoutes', label: 'Sell Routes', count: data.sellRoutes?.length || 0 },
    { id: 'swapRoutes', label: 'Swap Routes', count: data.swapRoutes?.length || 0 },
    { id: 'refRewards', label: 'Ref Rewards', count: data.refRewards?.length || 0 },
    { id: 'notifications', label: 'Notifications', count: data.notifications?.length || 0 },
    { id: 'notes', label: 'Notes', count: data.notes?.length ?? 0 },
  ];

  return (
    <div className="w-full flex flex-col gap-4">
      {data.permissions.viewKycFiles && (
        <div className="flex justify-end items-center gap-2">
          <button
            className="px-3 py-1.5 text-sm font-medium text-white rounded transition-colors bg-dfxBlue-800 hover:bg-dfxBlue-800/80"
            onClick={() => navigate(`/compliance/user/${numericUserDataId}/kyc`)}
          >
            KYC
          </button>
          <StyledIconButton
            icon={IconVariant.FILE}
            color={IconColor.BLUE}
            size={IconSize.MD}
            onClick={() => downloadFiles(userDataId)}
            isLoading={download?.isLoading}
          />
        </div>
      )}

      {/* A failed reload keeps the older dossier on the screen and says so */}
      {error && <ErrorHint message={`Reload failed: ${error}`} />}
      {download?.error && <ErrorHint message={download.error} />}

      {/* Top Section: (User Data | Middle Panels) | Splitter | (File Preview | Support Overview) */}
      <div ref={containerRef} className="flex min-h-[400px]">
        <div style={{ width: `${showRightPanel ? splitPercent : 100}%` }} className="flex gap-4 min-w-0 pr-2">
          <UserDataPanel
            userData={data.userData}
            userDataId={numericUserDataId}
            canRequestLimit={data.permissions.canRequestLimit}
            canCopyKycLinks={canCopyKycLinks}
            permissions={data.permissions}
            wide={isSupport}
            onLimitRequestCreated={loadData}
            onCreateNote={() => navigate(`/notes?userDataId=${numericUserDataId}&compose=1`)}
            users={data.users}
            onAccountAccessChanged={loadData}
          />

          {!isSupport && (
            <div className="flex-1 min-w-[300px] flex flex-col gap-4">
              {data.permissions.viewRecommendation && (
                <RecommendationPanel
                  kycSteps={data.kycSteps}
                  users={data.users}
                  userDataId={userDataId}
                  navigate={navigate}
                  canEditUsedRef={staffAccountPermissions(data.permissions).canEditUsedRef}
                  canShowResetRecommendation={staffAccountPermissions(data.permissions).canShowResetRecommendation}
                />
              )}
              {data.permissions.viewKycFiles && (
                <KycFilesPanel
                  kycFiles={data.kycFiles ?? []}
                  label={translate('screens/compliance', 'KYC Files')}
                  onOpenFile={openFile}
                />
              )}
              {data.permissions.viewIpLogs && <IpLogsPanel ipLogs={data.ipLogs ?? []} userDataId={numericUserDataId} />}
              {data.permissions.viewSupportIssues && (
                <SupportIssuesPanel
                  supportIssues={data.supportIssues ?? []}
                  userDataId={userDataId}
                  navigate={navigate}
                />
              )}
            </div>
          )}
        </div>

        {showRightPanel && (
          <>
            <div
              className="w-1.5 cursor-col-resize flex-shrink-0 group flex items-stretch"
              onMouseDown={handleSplitDrag}
            >
              <div className="w-0.5 mx-auto bg-dfxGray-400 group-hover:bg-dfxBlue-400 transition-colors rounded-full" />
            </div>
            <div style={{ width: `${100 - splitPercent}%` }} className="min-w-0 sticky top-4 self-start pl-2">
              {isSupport ? (
                <SupportUserOverviewPanel data={data} />
              ) : (
                <div className="flex flex-col gap-2">
                  {fileError && <ErrorHint message={fileError} />}
                  <FilePreviewPanel
                    preview={visiblePreview}
                    label={translate('screens/compliance', 'File Preview')}
                    onClose={() => setPreview(undefined)}
                    onDownload={downloadPreview}
                  />
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Bottom Section: Tabs */}
      <div className="w-full">
        <div className="flex border-b border-dfxGray-300">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === tab.id
                  ? 'text-dfxBlue-800 border-b-2 border-dfxBlue-800 bg-white'
                  : 'text-dfxGray-700 hover:text-dfxBlue-800 hover:bg-dfxGray-300'
              }`}
            >
              {tab.label} ({tab.count})
            </button>
          ))}
        </div>

        <div className="bg-white rounded-b-lg shadow-sm p-4">
          {activeTab === 'transactions' && (
            <TransactionsTable
              transactions={data.transactions}
              bankTxs={data.bankTxs}
              cryptoInputs={data.cryptoInputs}
              bankDatas={data.bankDatas}
              buyRoutes={data.buyRoutes}
              userData={data.userData}
              userDataId={numericUserDataId}
              expandedBankTxId={expandedBankTxId}
              expandedCryptoInputId={expandedCryptoInputId}
              expandedBankDataId={expandedBankDataId}
              expandedFiatOutputId={expandedFiatOutputId}
              expandedTxUid={expandedTxUid}
              canPerformActions={staffAccountPermissions(data.permissions).canPerformTransactionActions}
              onExpandBankTx={handleExpandBankTx}
              onExpandCryptoInput={handleExpandCryptoInput}
              onExpandBankData={handleExpandBankData}
              onExpandFiatOutput={handleExpandFiatOutput}
              onExpandTxUid={handleExpandTxUid}
              onStatusChanged={loadData}
              reloadMarks={transactionReloadMarks}
              details={transactionDetails}
            />
          )}

          {activeTab === 'users' && <UsersTable users={data.users} />}
          {activeTab === 'kycSteps' && <KycStepsTable kycSteps={data.kycSteps} />}
          {activeTab === 'kycLogs' && <KycLogsTable kycLogs={data.kycLogs ?? []} />}
          {activeTab === 'bankDatas' && <BankDatasTable bankDatas={data.bankDatas} />}
          {activeTab === 'buyRoutes' && <BuyRoutesTable buyRoutes={data.buyRoutes} />}
          {activeTab === 'sellRoutes' && <SellRoutesTable sellRoutes={data.sellRoutes} />}
          {activeTab === 'swapRoutes' && <SwapRoutesTable swapRoutes={data.swapRoutes} />}
          {activeTab === 'virtualIbans' && <VirtualIbansTable virtualIbans={data.virtualIbans} />}
          {activeTab === 'refRewards' && <RefRewardsTable refRewards={data.refRewards} />}
          {activeTab === 'notifications' && <NotificationsTable notifications={data.notifications} />}
          {activeTab === 'notes' && (
            <NotesTab notes={data.notes ?? []} userDataId={numericUserDataId} onChange={loadData} />
          )}
        </div>
      </div>
    </div>
  );
}
