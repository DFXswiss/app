import { AmlReason, CheckStatus, KycStatus } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { Fragment, useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ComplianceReviewHeader } from 'src/components/compliance/compliance-review-header';
import {
  ComplianceReviewFreigabePanel,
  ComplianceReviewFreigabeSaveParams,
} from 'src/components/compliance/freigabe-panel';
import { ComplianceReviewPanel } from 'src/components/compliance/compliance-review-panel';
import { ReviewCheckTab, ReviewTabConfig, reviewTabs } from 'src/components/compliance/compliance-review-configs';
import { FilePreviewPanel } from 'src/components/compliance/file-preview-panel';
import { StammdatenPanel } from 'src/components/compliance/stammdaten-panel';
import { BankDataReviewPanel } from 'src/components/compliance/bank-data-panel';
import { AmlCheckPendingPanel } from 'src/components/compliance/aml-check-panel';
import { IdentPanel } from 'src/components/compliance/ident-panel';
import { TaxResidenceResult } from 'src/components/compliance/tax-residence-result';
import { ErrorHint } from 'src/components/error-hint';
import {
  AmlDecision,
  ComplianceUserData,
  KycFile,
  KycStepInfo,
  TransactionInfo,
  useCompliance,
} from 'src/hooks/compliance.hook';
import { useComplianceGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useSplitPane } from 'src/hooks/split-pane.hook';
import { amlDecisionLogResults, buildKycLogMessage, findLatestStep, KycLogResult } from 'src/util/compliance-helpers';
import { formatReviewLogRecord, ReviewLogRecord } from 'src/util/review-log';
import { createFilePreview, FilePreviewSource } from 'src/util/safe-file-preview';
import { saveBufferedFile } from 'src/util/utils';

// Shown and recorded as the status of a step whose update the API took while the stored status could not be read back.
const UNCONFIRMED_STATUS = 'Unconfirmed';

// The KYC log entry of a saved AML decision that could not be written, on the account it belongs to. The reason is that of
// the last try whose answer came before the clerk left the account.
interface MissingAmlLog {
  userDataId: string;
  entry: string;
  saved: string;
  reason?: string;
}

// The NameChange and AddressChange steps the Stammdaten panel shows (one per name, findLatestStep), so the dot and
// the colour of its tab speak about the same steps as the panel and an older finished attempt does not count.
function latestChangeSteps(kycSteps: KycStepInfo[]): KycStepInfo[] {
  return ['NameChange', 'AddressChange']
    .map((name) => findLatestStep(kycSteps, name))
    .filter((s): s is KycStepInfo => s != null);
}

function findFiles(kycFiles: KycFile[], fileTypes: string[]): KycFile[] {
  return kycFiles.filter((f) => fileTypes.includes(f.type));
}

export default function ComplianceReviewScreen(): JSX.Element {
  useComplianceGuard();

  const { id: userDataId } = useParams();
  // loadData reads this at call time. A reload started on the previous account must not write that
  // account onto the route the clerk has since opened.
  const routeIdRef = useRef(userDataId);
  routeIdRef.current = userDataId;
  const navigateTo = useNavigate();
  const [searchParams] = useSearchParams();
  const initialTabParam = searchParams.get('tab') as ReviewCheckTab | null;
  // the id of the step an item of the Pending Reviews overview opened, for a tab that reviews one (stepFromUrl)
  const stepParam = searchParams.get('step');
  const onBack = useCallback(() => navigateTo('/compliance'), [navigateTo]);

  useLayoutOptions({ title: 'KYC Management', backButton: true, noMaxWidth: true, textStart: true, onBack });
  const {
    getUserData,
    setKycStatusCheck,
    updateKycStep,
    updateUserData,
    updateBankData,
    updateBuyCrypto,
    updateBuyFiat,
    resetBuyCryptoReviewAml,
    resetBuyFiatAml,
    generateOnboardingPdf,
    createKycLog,
    getKycFile,
  } = useCompliance();

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [data, setData] = useState<ComplianceUserData>();
  // The panels stay mounted until this render. Clear the previous account before paint, or its waiver
  // row still shows on the new route and can reload the old account over the new one.
  const [shownId, setShownId] = useState(userDataId);
  const [activeTab, setActiveTab] = useState<ReviewCheckTab | undefined>(initialTabParam ?? undefined);
  // The actions in flight, counted: an action that started on an account the clerk has left can end while an action of
  // the account now open is still in flight, and its end must not offer that one's buttons again.
  const [actionsInFlight, setActionsInFlight] = useState(0);
  const isSaving = actionsInFlight > 0;
  const setIsSaving = (saving: boolean): void => setActionsInFlight((count) => count + (saving ? 1 : -1));
  // Kept across reloads and account switches until written, each shown only on its own account: the entry holds the
  // clerk's note, and nothing else does.
  const [missingAmlLogs, setMissingAmlLogs] = useState<MissingAmlLog[]>([]);
  const missingAmlLogsRef = useRef<HTMLDivElement>(null);
  // The clerk decides at the bottom of the page and the missing entries show at its top: bring them into view. Raised for
  // an entry of the account still open only, so a late answer never moves the page of another one.
  const [missingAmlLogsShown, setMissingAmlLogsShown] = useState(0);
  useEffect(() => {
    missingAmlLogsRef.current?.scrollIntoView({ block: 'center' });
  }, [missingAmlLogsShown]);
  const [preview, setPreview] = useState<FilePreviewSource & { name: string; uid?: string }>();
  // Only the clerk's latest file request (view or download) may apply its answer. An account change
  // invalidates every request still in flight.
  const fileRequestRef = useRef(0);
  // Raised on every account switch. A bank data decision whose answer arrives after a switch (also A → B → A) must
  // not show its error on the account now open.
  const accountSwitchRef = useRef(0);
  // Raised on every load. A load applies its answer only when it is newer than the data shown (appliedLoadRef), so an
  // older answer never replaces a newer one; the error and the end of loading belong to the newest load alone. Two
  // events raise appliedLoadRef to the newest load started so far, so no load started before them applies afterwards:
  // a step update the API took while its account is open (handleSave), as such a load may have read the step before
  // the update, and every account switch (below), as a save of the account left can finish while another account is open,
  // where it guards nothing. Both count across accounts and are never reset: an answer of another account is dropped by
  // its route, and a load started before a switch stays at or below the floor the switch set.
  const loadRequestRef = useRef(0);
  const appliedLoadRef = useRef(0);
  if (userDataId !== shownId) {
    setShownId(userDataId);
    setData(undefined);
    setError(undefined);
    setIsLoading(true);
    accountSwitchRef.current += 1;
    // No load started before the switch applies afterwards, also after A → B → A. The switch's own load starts later, in
    // the effect below, and takes a number above this floor.
    appliedLoadRef.current = loadRequestRef.current;
    // A customer's file must never stay open next to another customer's account
    setPreview(undefined);
    fileRequestRef.current += 1;
  }
  const { containerRef, splitPercent, handleSplitDrag } = useSplitPane();

  // Returns what the API answered for the account of the route, also when the answer is not shown (dropped), and nothing
  // when no account is open or the load failed without throwing.
  const loadFresh = useCallback(
    async (options?: { throwOnError?: boolean }): Promise<ComplianceUserData | undefined> => {
      const id = routeIdRef.current;
      const request = ++loadRequestRef.current;
      const isNewest = (): boolean => routeIdRef.current === id && loadRequestRef.current === request;
      if (!id) {
        setError('No ID provided');
        setIsLoading(false);
        return undefined;
      }

      setIsLoading(true);
      setError(undefined);
      // A newest load whose answer a saved decision dropped (appliedLoadRef) leaves loading on: the save's own reload,
      // or the load of the route the clerk opened instead, always follows and ends it, so the screen never shows
      // "No data" in between. A load an account switch dropped is never the newest: every switch starts its own load.
      let dropped = false;
      try {
        const fresh = await getUserData(+id);
        if (routeIdRef.current === id && request > appliedLoadRef.current) {
          appliedLoadRef.current = request;
          setData(fresh);
        } else {
          dropped = true;
        }
        return fresh;
      } catch (e: unknown) {
        if (!isNewest()) return undefined;
        setError(e instanceof Error ? e.message : 'Unknown error');
        if (options?.throwOnError) throw e;
        return undefined;
      } finally {
        if (isNewest() && !dropped) setIsLoading(false);
      }
    },
    [getUserData],
  );

  const loadData = useCallback(
    async (options?: { throwOnError?: boolean }): Promise<void> => {
      await loadFresh(options);
    },
    [loadFresh],
  );

  useEffect(() => {
    // loadData's identity does not change with the route. The id does, and that must start a new load.
    routeIdRef.current = userDataId;
    loadData();
  }, [loadData, userDataId]);

  useEffect(() => {
    return () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    };
  }, [preview]);

  if (isLoading && !data) return <StyledLoadingSpinner size={SpinnerSize.LG} />;
  if (error && !data) return <ErrorHint message={error} />;
  if (!data) return <ErrorHint message="No data" />;

  const account = data;

  // A file answer that a newer file request or another account has overtaken is dropped
  async function openFile(file: KycFile): Promise<void> {
    const request = ++fileRequestRef.current;
    try {
      const { content } = await getKycFile(file.uid, 'View');
      if (fileRequestRef.current !== request) return;
      if (!content || content.type !== 'Buffer' || !Array.isArray(content.data)) {
        setError('Invalid file type');
        return;
      }
      setPreview({ ...createFilePreview(content.data), name: file.name, uid: file.uid });
    } catch (e: unknown) {
      if (fileRequestRef.current !== request) return;
      setError(e instanceof Error ? e.message : 'Error loading file');
    }
  }

  async function downloadPreview(): Promise<void> {
    if (!preview?.uid) return;
    const request = ++fileRequestRef.current;
    try {
      const { content, contentType } = await getKycFile(preview.uid, 'Download');
      if (fileRequestRef.current !== request) return;
      if (!content || content.type !== 'Buffer' || !Array.isArray(content.data)) {
        setError('Invalid file type');
        return;
      }
      saveBufferedFile(content, contentType, preview.name);
    } catch (e: unknown) {
      if (fileRequestRef.current !== request) return;
      setError(e instanceof Error ? e.message : 'Error downloading file');
    }
  }

  function deriveAmlAccountType(step: KycStepInfo | undefined): string | undefined {
    if (!step?.result) return undefined;
    try {
      const parsed = JSON.parse(step.result) as Record<string, unknown>;
      if (parsed.isOperational === true) return 'operativ tätige Gesellschaft';
    } catch {
      // ignore parse errors
    }
    return undefined;
  }

  // Where an action was started. Its answer may arrive after the clerk opened another account: a reload belongs only to
  // the account the action was made on while that account is open (isOnAccount, also after A → B → A), so it never
  // reloads another account, which would reset a review in progress there; a message of the action shows only when no
  // switch happened since (isSameAccount).
  function actionScope(): { isOnAccount: () => boolean; isSameAccount: () => boolean } {
    const attempt = accountSwitchRef.current;
    const startedOn = routeIdRef.current;
    return {
      isOnAccount: () => routeIdRef.current === startedOn,
      isSameAccount: () => accountSwitchRef.current === attempt,
    };
  }

  // The reload a clear row of the AML tab asks for once its waiver is written: only while its account is open.
  const reloadOpenAccount = (): Promise<void> => (routeIdRef.current === userDataId ? loadData() : Promise.resolve());

  async function handleFreigabeSave(params: ComplianceReviewFreigabeSaveParams): Promise<void> {
    const { isOnAccount, isSameAccount } = actionScope();
    setIsSaving(true);
    setError(undefined);
    try {
      // 1. Save KycStep
      await updateKycStep(params.stepId, {
        status: params.status,
        result: params.result,
        comment: params.comment,
      });

      const results: KycLogResult[] = [{ table: 'kycStep', column: 'status', value: params.status }];

      // 2. Update UserData if needed
      if (params.userDataUpdate && userDataId) {
        await updateUserData(+userDataId, params.userDataUpdate);
        for (const [col, val] of Object.entries(params.userDataUpdate)) {
          if (val == null) continue;
          results.push({ table: 'userData', column: col, value: String(val) });
        }
      }

      // 3. KycLog (Editor = processedBy aus den params, single source of truth)
      const clerk = params.pdfData?.processedBy;
      if (userDataId && clerk) {
        await createKycLog(+userDataId, buildKycLogMessage({ description: 'DfxApproval', clerk, results }));
      }

      // 4. Generate PDF if data provided
      if (params.pdfData && userDataId) {
        try {
          const { pdfData, fileName } = await generateOnboardingPdf(+userDataId, params.pdfData);

          // Show PDF in preview, unless the clerk has opened another account meanwhile
          if (routeIdRef.current === userDataId) {
            const bytes = Array.from(atob(pdfData), (char) => char.charCodeAt(0));
            setPreview({ ...createFilePreview(bytes), name: fileName });
          }
        } catch (e) {
          console.error('Failed to generate PDF:', e);
        }
      }

      // 5. Reload data (now includes the new PDF), only of the account the step was saved on
      if (isOnAccount()) await loadData();
    } catch (e: unknown) {
      if (isSameAccount()) setError(e instanceof Error ? e.message : 'Error saving');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSave(
    stepId: number,
    status: string,
    clerk: string,
    description: string,
    comment?: string,
    result?: string,
    review?: ReviewLogRecord,
  ): Promise<void> {
    // As in decideBankData: an answer that arrives after an account switch (also A → B → A) shows no error; it reloads
    // only while the account the decision was made on is open, also when the clerk came back to it (A → B → A). The
    // writes for that account still complete.
    const attempt = accountSwitchRef.current;
    const startedOn = routeIdRef.current;
    const isSameAccount = (): boolean => accountSwitchRef.current === attempt;
    const isOnSavedAccount = (): boolean => routeIdRef.current === startedOn;
    // the message loadData shows for the same failure
    const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : 'Unknown error');
    // the message of a write that failed
    const writeMessage = (e: unknown): string => (e instanceof Error ? e.message : 'Error saving');
    setIsSaving(true);
    setError(undefined);
    try {
      // the step update was refused: nothing is saved, and the error shows only on the account it was made on
      try {
        await updateKycStep(stepId, { status, comment, result });
      } catch (e: unknown) {
        if (isSameAccount()) setError(writeMessage(e));
        return;
      }

      // The step update answers without a body, and the API can store another status than the one sent (an accepted
      // entity declaration without an organization stays in ManualReview with OrganizationMissing). So the screen reads
      // the step back and records and shows what the API stored. No load started before the update applies afterwards
      // (appliedLoadRef), as it may have read the step before the update. When the update resolves while another
      // account is open, the switch away already set that floor.
      const floor = loadRequestRef.current;
      if (isOnSavedAccount()) appliedLoadRef.current = floor;

      // What failed after the step update. The API took the update, so nothing is sent a second time.
      let failure: string | undefined;

      // The tab can also show on a non-organization account that has the step; never write a company AML type there
      let amlResult: KycLogResult | undefined;
      if (effectiveTab === 'operationalActivity' && userDataId && account.userData.accountType === 'Organization') {
        const amlAccountType = deriveAmlAccountType(findLatestStep(account.kycSteps, 'OperationalActivity'));
        if (amlAccountType) {
          try {
            await updateUserData(+userDataId, { amlAccountType });
            amlResult = { table: 'userData', column: 'amlAccountType', value: amlAccountType };
          } catch (e: unknown) {
            failure = `the AML account type could not be set and no KYC log entry was written: ${writeMessage(e)}`;
          }
        }
      }

      // The read-back: the load of the screen while the account of the decision is open (also after A → B → A), so the
      // panel shows the stored step, and a plain read of that account, shown nowhere, after the clerk left it.
      let stored: string | undefined;
      let readBackFailure: string | undefined;
      try {
        const fresh = isOnSavedAccount()
          ? await loadFresh({ throwOnError: true })
          : startedOn
            ? await getUserData(+startedOn)
            : undefined;
        stored = fresh?.kycSteps.find((s) => s.id === stepId)?.status;
      } catch (e: unknown) {
        readBackFailure = errorMessage(e);
      }

      // The KYC log entry names the stored status, or that it is unconfirmed, and the status the clerk asked for where
      // that is another one. A review the step cannot store (readOnlyResult) is recorded here as well.
      if (userDataId && !failure) {
        const outcome = stored ?? UNCONFIRMED_STATUS;
        const results: KycLogResult[] = [{ table: 'kycStep', column: 'status', value: outcome }];
        if (outcome !== status) results.push({ table: 'kycStep', column: 'requestedStatus', value: status });
        if (amlResult) results.push(amlResult);
        const record = review && (outcome === status ? review : { ...review, storedStatus: outcome });
        const logComment = record ? formatReviewLogRecord(record) : undefined;
        try {
          await createKycLog(+userDataId, buildKycLogMessage({ description, clerk, results, comment: logComment }));
        } catch (e: unknown) {
          failure = `the KYC log entry failed: ${writeMessage(e)}`;
        }
      }

      // Without a read-back the step shows as unconfirmed, never as decided and never open for a second decision (which
      // the API would accept and, for a rejection, mail the customer again), until a load shows the stored step. A load
      // started after the update that already applied shows the stored step, so nothing is marked then.
      if (stored === undefined && isOnSavedAccount() && appliedLoadRef.current === floor) {
        setData(
          (current) =>
            current && {
              ...current,
              kycSteps: current.kycSteps.map((s) => (s.id === stepId ? { ...s, status: UNCONFIRMED_STATUS } : s)),
            },
        );
      }

      // the messages show only without a switch; another error shown meanwhile (a file request) stays when there is none
      if (!isSameAccount()) return;
      const outcomeNote =
        stored === undefined
          ? `The decision ${status} was sent, but the stored status could not be read back${
              readBackFailure ? `: ${readBackFailure}` : ''
            }`
          : stored !== status
            ? `The decision ${status} was sent, but the API stored the step as ${stored}`
            : undefined;
      if (outcomeNote) setError(failure ? `${outcomeNote}. In addition, ${failure}` : outcomeNote);
      else if (failure) setError(`The decision was saved, but ${failure}`);
    } finally {
      setIsSaving(false);
    }
  }

  // One audited operation: PUT bankData/:id writes the decision and its KYC log entry, with the clerk of the session,
  // in one database transaction, so the screen sends no log of its own.
  async function decideBankData(
    bankDataId: number,
    decision: { manualApproved?: boolean; approved?: boolean; status: string },
    fallbackError: string,
  ): Promise<void> {
    const attempt = accountSwitchRef.current;
    const startedOn = routeIdRef.current;
    setIsSaving(true);
    setError(undefined);
    try {
      await updateBankData(bankDataId, decision);
      // reload only the account the decision was made on, also when the clerk came back to it (A → B → A)
      if (routeIdRef.current === startedOn) await loadData();
    } catch (e: unknown) {
      // no error after an account switch (also A → B → A)
      if (accountSwitchRef.current === attempt) setError(e instanceof Error ? e.message : fallbackError);
    } finally {
      setIsSaving(false);
    }
  }

  async function handleBankDataApprove(bankDataId: number): Promise<void> {
    await decideBankData(bankDataId, { manualApproved: true, approved: true, status: 'Completed' }, 'Error approving');
  }

  async function handleBankDataReject(bankDataId: number): Promise<void> {
    await decideBankData(bankDataId, { manualApproved: false, approved: false, status: 'Failed' }, 'Error rejecting');
  }

  // The reload after a failed action goes through loadData like every other load: it shows only the account open when
  // it answers and never replaces newer data, so the data of an account the clerk has left never appears under another
  // account's route. The handlers call it only while the account of the action is open. Returns the reload's own
  // failure; a load another load or a switch overtook throws nothing.
  async function reloadAfterFailure(): Promise<string | undefined> {
    try {
      await loadData({ throwOnError: true });
      return undefined;
    } catch (reloadError: unknown) {
      return reloadError instanceof Error ? reloadError.message : 'Unknown error';
    }
  }

  // Sends a rejected row back to the review list. approved and manualApproved stay as they are: with ManualReview the
  // API's AML check stops before it reads them, and the next approve or reject overwrites them.
  async function handleBankDataReReview(bankDataId: number): Promise<void> {
    await decideBankData(bankDataId, { status: 'ManualReview' }, 'Error resetting to manual review');
  }

  async function handleSetKycStatusCheck(): Promise<void> {
    const currentKycStatus = account.userData.kycStatus;
    if (!userDataId || !currentKycStatus || currentKycStatus === KycStatus.CHECK) return;

    // as in handleSave: the error of this action shows only on the account it was made on, never after a switch, and
    // its reload, after a failure or a success, starts only while that account is open
    const { isOnAccount, isSameAccount } = actionScope();
    setIsSaving(true);
    setError(undefined);
    try {
      try {
        await setKycStatusCheck(+userDataId, currentKycStatus as KycStatus);
      } catch (e: unknown) {
        if (!isOnAccount()) return;
        const message = e instanceof Error ? e.message : typeof e === 'string' ? e : 'Unknown error';
        const failure = `KYC status could not be changed to Check: ${message}`;
        const reloadFailure = await reloadAfterFailure();
        if (isSameAccount()) setError(reloadFailure ? `${failure}. Reload failed: ${reloadFailure}` : failure);
        return;
      }

      if (!isOnAccount()) return;
      try {
        await loadData({ throwOnError: true });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : 'Unknown error';
        if (isSameAccount()) setError(`KYC status was changed to Check, but the data refresh failed: ${message}`);
      }
    } finally {
      setIsSaving(false);
    }
  }

  // Where the API stores the clerk's note (canSendAmlNote) this is one audited operation: it writes the decision and the
  // note, with the clerk of the session, into the transaction and the customer's KYC log in one step, and the screen
  // sends no log of its own. Otherwise the panel names a clerk, and the screen writes the entry (log) after the decision.
  // Nothing is sent that could not be logged: without a note, without a customer to log it on, or without a transaction
  // to decide. Resolves to whether the decision was saved, so the panel keeps the typed note when not. A saved decision
  // whose entry failed is not sent again: the screen keeps the entry and offers to write only that (missingAmlLogs).
  async function saveAmlDecision(
    tx: TransactionInfo,
    note: string,
    send: () => Promise<void>,
    messages: { failed: string; saved: string },
    log?: { clerk: string; results: KycLogResult[] },
  ): Promise<boolean> {
    const refusal = !userDataId
      ? 'no customer is assigned, so the note cannot be logged'
      : !note.trim()
        ? 'a note is required'
        : tx.buyCryptoId == null && tx.buyFiatId == null
          ? 'the transaction has no BuyCrypto or BuyFiat'
          : undefined;
    if (refusal || !userDataId) {
      setError(`${messages.failed}: ${refusal}. Nothing was saved.`);
      return false;
    }

    // as in handleSave: a message of this action shows only on the account it was made on, never after a switch, and
    // its reload, after a failure or a success, starts only while that account is open
    const { isOnAccount, isSameAccount } = actionScope();
    setIsSaving(true);
    setError(undefined);
    try {
      try {
        await send();
      } catch (e: unknown) {
        if (!isOnAccount()) return false;
        const failure = `${messages.failed}: ${e instanceof Error ? e.message : 'Unknown error'}`;
        const reloadFailure = await reloadAfterFailure();
        if (isSameAccount()) setError(reloadFailure ? `${failure}. Reload failed: ${reloadFailure}` : failure);
        return false;
      }

      if (log) {
        const { clerk, results } = log;
        const entry = buildKycLogMessage({ description: 'AmlCheck', clerk, results, comment: note });
        try {
          await createKycLog(+userDataId, entry);
        } catch (e: unknown) {
          // the entry is kept in any case, as nothing else holds the note
          const reason = isSameAccount() ? (e instanceof Error ? e.message : 'Unknown error') : undefined;
          setMissingAmlLogs((logs) => [...logs, { userDataId, entry, saved: messages.saved, reason }]);
          if (isSameAccount()) setMissingAmlLogsShown((count) => count + 1);
        }
      }

      if (!isOnAccount()) return true;
      try {
        await loadData({ throwOnError: true });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : 'Unknown error';
        if (isSameAccount()) setError(`${messages.saved}, but the data refresh failed: ${message}`);
      }
      return true;
    } finally {
      setIsSaving(false);
    }
  }

  // Writes the entry a saved AML decision is missing, and nothing else: the decision is not sent again.
  async function writeMissingAmlLog(missing: MissingAmlLog): Promise<void> {
    const { isOnAccount, isSameAccount } = actionScope();
    setIsSaving(true);
    try {
      try {
        await createKycLog(+missing.userDataId, missing.entry);
      } catch (e: unknown) {
        // the entry stays missing; after a switch it keeps the message it had
        if (!isSameAccount()) return;
        const reason = e instanceof Error ? e.message : 'Unknown error';
        setMissingAmlLogs((logs) => logs.map((log) => (log === missing ? { ...log, reason } : log)));
        return;
      }
      setMissingAmlLogs((logs) => logs.filter((log) => log !== missing));
      if (isOnAccount()) await loadData();
    } finally {
      setIsSaving(false);
    }
  }

  function amlLogResults(
    tx: TransactionInfo,
    decision: Pick<AmlDecision, 'amlCheck'> & Partial<AmlDecision>,
  ): KycLogResult[] {
    const { id: transactionId, amlCheck, amlReason } = tx;
    const target =
      tx.buyCryptoId != null
        ? { table: 'buyCrypto' as const, id: tx.buyCryptoId }
        : { table: 'buyFiat' as const, id: tx.buyFiatId as number };
    return amlDecisionLogResults({ ...target, transactionId, amlCheck, amlReason }, decision);
  }

  async function handleAmlUpdate(tx: TransactionInfo, decision: AmlDecision, logClerk?: string): Promise<boolean> {
    const { note, ...withoutNote } = decision;
    const request = logClerk ? withoutNote : decision;

    return saveAmlDecision(
      tx,
      note,
      () =>
        tx.buyCryptoId != null
          ? updateBuyCrypto(tx.buyCryptoId, request)
          : updateBuyFiat(tx.buyFiatId as number, request),
      { failed: 'Saving the AML decision failed', saved: 'The AML decision was saved' },
      logClerk ? { clerk: logClerk, results: amlLogResults(tx, decision) } : undefined,
    );
  }

  async function handleAmlReset(tx: TransactionInfo, note: string, logClerk?: string): Promise<boolean> {
    const sentNote = logClerk ? undefined : note;
    return saveAmlDecision(
      tx,
      note,
      async () => {
        if (tx.buyCryptoId == null) return resetBuyFiatAml(tx.buyFiatId as number, sentNote);
        if (!tx.amlCheck) throw new Error('Current BuyCrypto AML status is missing; reload the transaction');
        return resetBuyCryptoReviewAml(tx.buyCryptoId, {
          expectedAmlCheck: tx.amlCheck as CheckStatus,
          expectedAmlReason: (tx.amlReason as AmlReason | undefined) ?? null,
          ...(sentNote ? { note: sentNote } : {}),
        });
      },
      { failed: 'Resetting the AML check failed', saved: 'The AML check was reset' },
      logClerk ? { clerk: logClerk, results: amlLogResults(tx, { amlCheck: 'Reset' }) } : undefined,
    );
  }

  // An account-type tab also shows when the account has its step, so a step opened on another
  // account type (e.g. Statutes on a personal account) can still be reviewed and rejected
  // A tab of a step the API switches itself (onlyWithStep) shows only when the account has that step
  const accountType = String(data.userData.accountType ?? '');
  const visibleTabs = reviewTabs.filter((t) => {
    const hasStep = data.kycSteps.some((s) => s.name === t.stepName);
    if (t.onlyWithStep) return hasStep;
    return !t.accountTypes || t.accountTypes.includes(accountType) || hasStep;
  });

  const effectiveTab = activeTab && visibleTabs.some((t) => t.key === activeTab) ? activeTab : visibleTabs[0].key;
  if (effectiveTab && effectiveTab !== activeTab) setActiveTab(effectiveTab);

  const activeConfig = visibleTabs.find((t) => t.key === effectiveTab) as ReviewTabConfig;

  // An account can have several attempts of a step in review at once, and the Pending Reviews overview lists each: a
  // link that names a step opens exactly that step of this account and of the tab, for its result, checks, decision,
  // read-back and status. A step the account does not have under that name is said so, and no other attempt is shown
  // in its place.
  const namesStep = !!activeConfig.stepFromUrl && !!stepParam;
  const linkedStep = namesStep
    ? account.kycSteps.find((s) => s.name === activeConfig.stepName && String(s.id) === stepParam)
    : undefined;

  // The step of a step tab: the open tab whose link names one of its steps (stepFromUrl) reviews that step; every
  // other tab reviews the step findLatestStep picks. The tab's dot and colour and its panel all read this step, so
  // they always speak about the same step. A link that names no step of the tab changes nothing on the tab: its panel
  // says so instead of reviewing a step.
  function stepOfTab(tab: ReviewTabConfig): KycStepInfo | undefined {
    if (!tab.stepName) return undefined;
    if (linkedStep && tab.key === effectiveTab) return linkedStep;
    return findLatestStep(account.kycSteps, tab.stepName);
  }

  function getTabBadge(tab: ReviewTabConfig): JSX.Element | null {
    if (tab.key === 'bankDataReview') {
      const count = account.bankDatas.filter((b) => b.status === 'ManualReview').length;
      return count > 0 ? (
        <span className="ml-1 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-dfxBlue-800 text-white">{count}</span>
      ) : null;
    }
    if (tab.key === 'amlPending') {
      const count = account.transactions.filter(
        (tx) => tx.type != null && tx.amlCheck === 'Pending' && tx.amlReason === 'ManualCheck',
      ).length;
      return count > 0 ? (
        <span className="ml-1 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-dfxBlue-800 text-white">{count}</span>
      ) : null;
    }
    if (tab.key === 'stammdaten') {
      const hasChanges = latestChangeSteps(account.kycSteps).some((s) => !['Completed', 'Failed'].includes(s.status));
      return hasChanges ? <span className="ml-1 inline-block w-2 h-2 rounded-full bg-dfxYellow-500" /> : null;
    }
    // KYC step-based tabs
    if (tab.stepName) {
      const step = stepOfTab(tab);
      return step ? (
        <span
          className={`ml-1 inline-block w-2 h-2 rounded-full ${
            step.status === 'Completed'
              ? 'bg-dfxGreen-100'
              : step.status === 'Failed'
                ? 'bg-dfxRed-100'
                : 'bg-dfxYellow-500'
          }`}
        />
      ) : null;
    }
    return null;
  }

  function getTabColor(tab: ReviewTabConfig): string {
    const green = 'bg-dfxGreen-100/20 text-dfxGreen-100 hover:bg-dfxGreen-100/30';
    const red = 'bg-dfxRed-100/20 text-dfxRed-100 hover:bg-dfxRed-100/30';
    const gray = 'bg-dfxGray-300 text-dfxGray-700 hover:bg-dfxGray-400';

    if (tab.key === 'stammdaten') {
      const steps = latestChangeSteps(account.kycSteps);
      if (steps.length === 0) return gray;
      if (steps.some((s) => s.status === 'Failed')) return red;
      if (steps.every((s) => s.status === 'Completed')) return green;
      return gray;
    }

    if (tab.key === 'bankDataReview') {
      const entries = account.bankDatas;
      if (entries.some((b) => b.status === 'Failed')) return red;
      const pending = entries.filter((b) => b.status === 'ManualReview');
      if (entries.length > 0 && pending.length === 0) return green;
      return gray;
    }

    if (tab.key === 'amlPending') {
      const txs = account.transactions.filter((tx) => tx.type != null && tx.amlReason === 'ManualCheck');
      if (txs.some((tx) => tx.amlCheck === 'Fail')) return red;
      const hasPending = txs.some((tx) => tx.amlCheck === 'Pending');
      if (txs.length > 0 && !hasPending) return green;
      return gray;
    }

    if (tab.stepName) {
      const step = stepOfTab(tab);
      if (step?.status === 'Completed') return green;
      if (step?.status === 'Failed') return red;
    }

    return gray;
  }

  const reviewStep = namesStep ? linkedStep : stepOfTab(activeConfig);
  const accountMissingLogs = missingAmlLogs.filter((missing) => missing.userDataId === userDataId);

  return (
    <div className="w-full flex flex-col gap-4">
      {error && <ErrorHint message={error} />}
      {accountMissingLogs.length > 0 && (
        <div ref={missingAmlLogsRef} className="flex flex-col gap-4">
          {accountMissingLogs.map((missing, index) => (
            <div key={index} className="bg-white rounded-lg shadow-sm p-4 text-left flex flex-col items-start gap-3">
              <ErrorHint
                message={`${missing.saved}, but the note could not be logged${missing.reason ? `: ${missing.reason}` : ''}`}
              />
              <p className="text-sm text-dfxBlue-800 whitespace-pre-wrap break-words">{missing.entry}</p>
              <button
                type="button"
                className="px-4 py-2 text-sm text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded-lg transition-colors disabled:opacity-50"
                disabled={isSaving}
                onClick={() => writeMissingAmlLog(missing)}
              >
                Nur den Log-Eintrag nochmals schreiben
              </button>
            </div>
          ))}
        </div>
      )}

      <div ref={containerRef} className="flex">
        {/* Left: Header + Tabs */}
        <div style={{ width: `${splitPercent}%` }} className="flex flex-col gap-4 min-w-0 pr-2">
          <ComplianceReviewHeader
            userData={data.userData}
            kycSteps={data.kycSteps}
            isSaving={isSaving}
            onSetKycStatusCheck={handleSetKycStatusCheck}
          />

          {/* Tab Bar */}
          <div className="flex flex-wrap gap-1">
            {visibleTabs.map((tab, index) => {
              const prevTab = index > 0 ? visibleTabs[index - 1] : null;
              // Strong break between the Tx review/admin tabs and the KYC onboarding tabs.
              const showSeparator = prevTab && prevTab.group !== tab.group;

              return (
                <Fragment key={tab.key}>
                  {showSeparator && <div className="w-0.5 bg-dfxBlue-400 mx-4 h-8 self-center" />}
                  <button
                    className={`px-3 py-2 text-xs font-medium rounded-t-lg whitespace-nowrap transition-colors ${
                      effectiveTab === tab.key
                        ? 'bg-white text-dfxBlue-800 border-b-2 border-dfxBlue-800'
                        : getTabColor(tab)
                    }`}
                    onClick={() => setActiveTab(tab.key)}
                  >
                    {tab.label}
                    {getTabBadge(tab)}
                  </button>
                </Fragment>
              );
            })}
          </div>

          {/* Active Panel */}
          {effectiveTab === 'freigabe' ? (
            <ComplianceReviewFreigabePanel
              step={reviewStep}
              userData={data.userData}
              kycSteps={data.kycSteps}
              kycFiles={data.kycFiles ?? []}
              onOpenFile={openFile}
              onSave={handleFreigabeSave}
              isSaving={isSaving}
            />
          ) : effectiveTab === 'stammdaten' ? (
            <StammdatenPanel data={data} onOpenFile={openFile} onSave={handleSave} isSaving={isSaving} />
          ) : effectiveTab === 'ident' ? (
            <IdentPanel data={data} onOpenFile={openFile} onSave={handleSave} isSaving={isSaving} />
          ) : effectiveTab === 'bankDataReview' ? (
            <BankDataReviewPanel
              bankDatas={data.bankDatas}
              userData={data.userData}
              onApprove={handleBankDataApprove}
              onReject={handleBankDataReject}
              onReReview={handleBankDataReReview}
              isSaving={isSaving}
            />
          ) : effectiveTab === 'amlPending' ? (
            <AmlCheckPendingPanel
              data={data}
              isSaving={isSaving}
              onUpdate={handleAmlUpdate}
              onReset={handleAmlReset}
              onRefUserKycCleared={reloadOpenAccount}
              onScorechainCleared={reloadOpenAccount}
            />
          ) : namesStep && !reviewStep ? (
            <div role="alert" className="bg-white rounded-lg shadow-sm p-6 text-center text-dfxRed-100">
              Der Step {stepParam} ist kein {activeConfig.stepName}-Step dieses Kontos.
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {effectiveTab === 'taxResidence' && (
                <TaxResidenceResult step={reviewStep} currentAccountType={data.userData.accountType} />
              )}
              <ComplianceReviewPanel
                step={reviewStep}
                files={findFiles(data.kycFiles ?? [], activeConfig.fileTypes)}
                allFiles={data.kycFiles ?? []}
                checkItems={activeConfig.checkItems}
                showResult={activeConfig.showResult}
                readOnlyResult={activeConfig.readOnlyResult}
                decisionLabel={activeConfig.decisionLabel}
                rejectionReasons={activeConfig.rejectionReasons}
                reasonRequired={activeConfig.reasonRequired}
                declaredAccountType={activeConfig.declaredAccountType?.(reviewStep)}
                userData={data.userData}
                kycSteps={data.kycSteps}
                onOpenFile={openFile}
                onSave={handleSave}
                isSaving={isSaving}
              />
            </div>
          )}
        </div>

        {/* Draggable Splitter */}
        <div className="w-1.5 cursor-col-resize flex-shrink-0 group flex items-stretch" onMouseDown={handleSplitDrag}>
          <div className="w-0.5 mx-auto bg-dfxGray-400 group-hover:bg-dfxBlue-400 transition-colors rounded-full" />
        </div>

        {/* Right: File Preview */}
        <div style={{ width: `${100 - splitPercent}%` }} className="min-w-0 sticky top-4 self-start pl-2">
          <FilePreviewPanel
            preview={preview}
            label="File Preview"
            onClose={() => setPreview(undefined)}
            onDownload={downloadPreview}
          />
        </div>
      </div>
    </div>
  );
}
