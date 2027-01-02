import { Department, SupportIssueInternalState } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { MutableRefObject, useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { useParams } from 'react-router-dom';
import { FilePreviewPanel } from 'src/components/compliance/file-preview-panel';
import { LimitRequestDecisionForm } from 'src/components/compliance/limit-request-decision-form';
import { ErrorHint } from 'src/components/error-hint';
import { InfoPanel, InfoRow, SupportMessageList } from 'src/components/support/info-panel';
import { ReplySuggestionPanel } from 'src/components/support/reply-suggestion-panel';
import { TicketNotePanel } from 'src/components/support/ticket-note-panel';
import { VipStar } from 'src/components/support/vip-star';
import { TemplateArrayPickerModal } from 'src/components/support-templates/template-array-picker-modal';
import { TemplatePickerModal } from 'src/components/support-templates/template-picker-modal';
import { useSessionUser } from 'src/contexts/session-user.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { LimitRequestFinalDecisions, TransactionInfo, UserDataDetail, useCompliance } from 'src/hooks/compliance.hook';
import { useSupportDashboardGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { useSplitPane } from 'src/hooks/split-pane.hook';
import {
  ASSIGNABLE_DEPARTMENTS,
  SupportIssueInternalData,
  SupportMessageInfo,
  SupportReplySuggestion,
  useSupportDashboard,
} from 'src/hooks/support-dashboard.hook';
import { useSupportDraft } from 'src/hooks/support-draft.hook';
import { TemplatePlaceholder, useTemplates } from 'src/hooks/support-templates.hook';
import { STAFF_NAME_MISSING, staffNameLoadError } from 'src/components/compliance/staff-identity';
import { useStaffVerifiedName } from 'src/hooks/staff-verified-name.hook';
import { formatDateTime, statusBadge } from 'src/util/compliance-helpers';
import { isSendShortcut } from 'src/util/message-composer';
import { reasonLabel, typeLabel } from 'src/util/support-helpers';
import { readDraft, writeDraft } from 'src/util/support-draft';
import { createFilePreview, FilePreviewSource } from 'src/util/safe-file-preview';
import { saveBufferedFile, toBase64 } from 'src/util/utils';
import { staffSessionCapabilities } from 'src/util/staff-action-capability.util';

const PLACEHOLDER_CHECK_DEBOUNCE_MS = 300;

interface MessageCheck {
  text: string;
  placeholders: TemplatePlaceholder[];
  error?: string;
}

// The decisions on a reply suggestion that the API has not answered yet, by ticket, each with the screen it was taken
// on. Leaving the ticket for the list or the customer profile unmounts that screen while the decision goes on, so a
// screen opened for the ticket meanwhile finds it here. The end names the accepted text, if there is one.
const decisionsInFlight = new Map<string, { screen: MutableRefObject<boolean>; end: Promise<string | undefined> }>();

function appendText(prev: string, text: string): string {
  return prev ? `${prev}\n${text}` : text;
}

export default function SupportDashboardIssueScreen(): JSX.Element {
  useSupportDashboardGuard();

  const { id } = useParams();
  const { translate } = useSettingsContext();
  const { user: staffUser } = useSessionUser();
  const { canOpenComplianceArea: canAccessCompliance, canHandleReplySuggestions } = staffSessionCapabilities(staffUser);
  const {
    getIssueData,
    updateIssue,
    sendMessage,
    getIssueMessages,
    getMessageFile,
    getClerks,
    getReplySuggestion,
    acceptReplySuggestion,
    rejectReplySuggestion,
  } = useSupportDashboard();
  const { getUserData } = useCompliance();
  const { resolveTemplate, checkPlaceholders } = useTemplates();
  const { navigate } = useNavigation();

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const loadErrorTicketIdRef = useRef<string | undefined>(undefined);
  const [actionError, setActionError] = useState<string>();
  const [issueData, setIssueData] = useState<SupportIssueInternalData>();
  const [messages, setMessages] = useState<SupportMessageInfo[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const visibleIdsRef = useRef<Set<number>>(new Set());
  const [clerks, setClerks] = useState<string[]>([]);

  // Update form state
  const [updateState, setUpdateState] = useState('');
  const [updateDepartment, setUpdateDepartment] = useState('');
  const [updateClerk, setUpdateClerk] = useState('');
  const [isUpdating, setIsUpdating] = useState(false);
  const updatingIssueIdsRef = useRef(new Set<string>());
  const messageLoadSeqRef = useRef(0);
  const issueLoadSeqRef = useRef(0);
  const filePreviewSeqRef = useRef(0);

  // Message form state
  // Draft persisted per ticket, so a detour to the customer profile does not lose the text.
  const [messageText, setMessageText, clearDraft] = useSupportDraft(id);
  // Live ticket id for in-flight send catch: the closure's `id` stays the send-start id.
  const idRef = useRef(id);
  idRef.current = id;
  const { name: messageAuthor, isLoading: isLoadingAuthor, error: authorError } = useStaffVerifiedName();
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isSending, setIsSending] = useState(false);
  const sendingIssueIdsRef = useRef(new Set<string>());
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Reply suggestion state. The sequence drops every answer that a later load or a decision has overtaken.
  const [suggestion, setSuggestion] = useState<SupportReplySuggestion>();
  const [isDeciding, setIsDeciding] = useState(false);
  const suggestionLoadSeqRef = useRef(0);
  const isMountedRef = useRef(false);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Template state
  const [userDataDetail, setUserDataDetail] = useState<UserDataDetail>();
  const [userTransactions, setUserTransactions] = useState<TransactionInfo[]>([]);
  const [isUserDataLoading, setIsUserDataLoading] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [pendingTemplateContent, setPendingTemplateContent] = useState<string>();
  // Template inserts whose fill the API has not answered yet. Send waits for them, so a filled template never lands in
  // a composer whose text is already on its way.
  const insertsInFlightRef = useRef(0);
  const [isInsertingTemplate, setIsInsertingTemplate] = useState(false);

  // File preview state
  const [filePreview, setFilePreview] = useState<FilePreviewSource & { name: string; messageId: number }>();
  // Internal customer note in progress (undefined = composer closed). Screen-level so it survives the
  // reload spinner after Update. noteGenRef invalidates an in-flight create after a ticket change
  // (including A→B→A) without blocking onCreated for a same-ticket reload spinner.
  const [noteDraft, setNoteDraft] = useState<{ text: string }>();
  const noteGenRef = useRef(0);
  // Same generation gate for in-flight issue/message/file/update/send work. idRef.current = id on
  // every render cannot ignore a first-A request after A→B→A.
  const requestGenRef = useRef(0);
  const noteGenAtRender = noteGenRef.current;
  const { containerRef, splitPercent, handleSplitDrag } = useSplitPane();

  const isComplianceDept = issueData?.department === Department.COMPLIANCE;

  useLayoutOptions({
    title: translate('screens/support', 'Support Issue'),
    backButton: true,
    noMaxWidth: true,
    textStart: true,
  });

  useEffect(() => {
    getClerks()
      .then((list) => {
        setClerks(list);
      })
      .catch(() => undefined);
  }, [getClerks]);

  const loadIssue = useCallback((): void => {
    if (!id || idRef.current !== id) return;
    const requestId = id;
    const gen = requestGenRef.current;
    const seq = ++issueLoadSeqRef.current;
    setLoadError(undefined);
    setIsLoading(true);
    getIssueData(+requestId)
      .then((data) => {
        if (idRef.current !== requestId || requestGenRef.current !== gen || issueLoadSeqRef.current !== seq) return;
        setIssueData(data);
        setUpdateState(data.state);
        setUpdateDepartment(data.department ?? '');
        setUpdateClerk(data.clerk ?? '');
      })
      .catch((e: Error) => {
        if (idRef.current !== requestId || requestGenRef.current !== gen || issueLoadSeqRef.current !== seq) return;
        loadErrorTicketIdRef.current = requestId;
        setLoadError(e.message ?? 'Unknown error');
      })
      .finally(() => {
        if (idRef.current === requestId && requestGenRef.current === gen && issueLoadSeqRef.current === seq) {
          setIsLoading(false);
        }
      });
  }, [id, getIssueData]);

  const loadMessages = useCallback((): void => {
    if (!issueData?.uid || !id || issueData.id !== +id) return;
    const requestId = id;
    const gen = requestGenRef.current;
    const seq = ++messageLoadSeqRef.current;
    getIssueMessages(issueData.uid)
      .then((fetched) => {
        if (idRef.current !== requestId || requestGenRef.current !== gen || messageLoadSeqRef.current !== seq) return;
        setMessages(fetched);
        setPendingCount(0);
      })
      .catch((e: Error) => {
        if (idRef.current !== requestId || requestGenRef.current !== gen || messageLoadSeqRef.current !== seq) return;
        setActionError(e.message ?? 'Failed to load messages');
      });
  }, [issueData?.uid, issueData?.id, id, getIssueMessages]);

  const pollForNewMessages = useCallback((): void => {
    if (!issueData?.uid || !id || issueData.id !== +id) return;
    const requestId = id;
    const gen = requestGenRef.current;
    const seq = messageLoadSeqRef.current;
    getIssueMessages(issueData.uid)
      .then((fetched) => {
        if (idRef.current !== requestId || requestGenRef.current !== gen || messageLoadSeqRef.current !== seq) {
          return;
        }
        const newCount = fetched.filter((m) => !visibleIdsRef.current.has(m.id)).length;
        if (newCount > 0) setPendingCount(newCount);
      })
      .catch((e: Error) => {
        if (idRef.current !== requestId || requestGenRef.current !== gen || messageLoadSeqRef.current !== seq) {
          return;
        }
        setActionError(e.message ?? 'Failed to load messages');
      });
  }, [issueData?.uid, issueData?.id, id, getIssueMessages]);

  // Loads the suggestion that awaits a decision. Answers whether the server was read for the ticket still on screen. A
  // failure is named only while no other error is, so the poll never replaces one the clerk still has to read. An API
  // that does not offer suggestions (an older one, or one that refuses them to the session) is never asked for one, and
  // once it stops offering them, neither the shown suggestion nor the answer of a pending load counts any more.
  const loadSuggestion = useCallback(async (): Promise<boolean> => {
    const seq = ++suggestionLoadSeqRef.current;
    if (!id || !canHandleReplySuggestions) {
      setSuggestion(undefined);
      return false;
    }
    try {
      const loaded = await getReplySuggestion(+id);
      if (suggestionLoadSeqRef.current !== seq) return false;
      setSuggestion(loaded);
      return true;
    } catch (e: unknown) {
      if (suggestionLoadSeqRef.current === seq) {
        const message = e instanceof Error ? e.message : 'Failed to load reply suggestion';
        setActionError((shown) => shown ?? message);
      }
      return false;
    }
  }, [id, canHandleReplySuggestions, getReplySuggestion]);
  // The loader of the newest render: for the effect below, which must not start over when the loader changes (it would
  // add an accepted text twice), and for a decision that ends after the API stopped offering suggestions.
  const loadSuggestionRef = useRef(loadSuggestion);
  loadSuggestionRef.current = loadSuggestion;

  // Clear send UI, an in-progress note draft, the previous ticket's messages, issueData, and
  // template-picker state when navigating to a different ticket. The screen does not remount on
  // :id change; leaving `messages` in place would paint ticket A's thread on route B until
  // loadMessages returns (or forever if it fails). Leaving `issueData` would keep
  // `issueData.id !== +id` true, so the mismatch spinner outranks ErrorHint if B's load fails.
  // Leaving the picker open (or its in-flight user-data load) would reopen it on B with A's
  // customer data after B's spinner. Runs before loadIssue so the new generation is captured by
  // the in-flight started for this id.
  useEffect(() => {
    setIsSending(id != null && sendingIssueIdsRef.current.has(id));
    setIsUpdating(id != null && updatingIssueIdsRef.current.has(id));
    setIsDeciding(id != null && decisionsInFlight.has(id));
    setSuggestion(undefined);
    suggestionLoadSeqRef.current += 1;
    messageLoadSeqRef.current += 1;
    issueLoadSeqRef.current += 1;
    filePreviewSeqRef.current += 1;
    setSelectedFiles([]);
    setActionError(undefined);
    setLoadError(undefined);
    setIssueData(undefined);
    setNoteDraft(undefined);
    noteGenRef.current += 1;
    requestGenRef.current += 1;
    setMessages([]);
    setPendingCount(0);
    setTemplatePickerOpen(false);
    setPendingTemplateContent(undefined);
    insertsInFlightRef.current = 0;
    setIsInsertingTemplate(false);
    setIsUserDataLoading(false);
    setUserDataDetail(undefined);
    setUserTransactions([]);
    setFilePreview((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return undefined;
    });
  }, [id]);

  useEffect(() => {
    loadIssue();
  }, [loadIssue]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    void loadSuggestion();
  }, [loadSuggestion]);

  // A decision taken on a screen the clerk has left since: once it has ended, an accepted text goes below what the
  // composer holds by now, and the server is read again before the buttons open. The composer counts, not the stored
  // draft: when the browser refuses the storage, only the composer has the newest text.
  useEffect(() => {
    const decision = id ? decisionsInFlight.get(id) : undefined;
    if (!decision || decision.screen === isMountedRef) return;
    let isCurrent = true;
    void decision.end.then(async (accepted) => {
      if (!isCurrent) return;
      if (accepted) setMessageText((prev) => appendText(prev, accepted));
      const isRead = await loadSuggestionRef.current();
      if (!isCurrent) return;
      if (!isRead) setSuggestion(undefined);
      setIsDeciding(false);
    });
    return () => {
      isCurrent = false;
    };
  }, [id, setMessageText]);

  // Reset cached UserData when the issue (and thus the account) changes
  useEffect(() => {
    setUserDataDetail(undefined);
    setUserTransactions([]);
  }, [issueData?.account.id]);

  async function openTemplatePicker(accountId: number): Promise<void> {
    const gen = requestGenRef.current;
    if (userDataDetail) {
      setTemplatePickerOpen(true);
      return;
    }
    setIsUserDataLoading(true);
    try {
      const data = await getUserData(accountId);
      if (requestGenRef.current !== gen) return;
      setUserDataDetail(data.userData);
      setUserTransactions(data.transactions ?? []);
      setTemplatePickerOpen(true);
    } catch (e: unknown) {
      if (requestGenRef.current !== gen) return;
      setActionError(e instanceof Error ? e.message : 'Failed to load user data for templates');
    } finally {
      if (requestGenRef.current === gen) setIsUserDataLoading(false);
    }
  }

  // Track visible message IDs for polling delta
  useEffect(() => {
    visibleIdsRef.current = new Set(messages.map((m) => m.id));
  }, [messages]);

  // Polling for new messages (non-intrusive, sets pendingCount) and for a suggestion that arrived meanwhile. While a
  // decision on this ticket is in flight, its outcome decides what the panel shows.
  useEffect(() => {
    const interval = setInterval(() => {
      pollForNewMessages();
      if (id && !decisionsInFlight.has(id)) void loadSuggestion();
    }, 15000);
    return () => clearInterval(interval);
  }, [id, pollForNewMessages, loadSuggestion]);

  // Scroll messages container to bottom when messages change (initial load, send, manual reload)
  useEffect(() => {
    const el = messagesContainerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // The Update button is disabled while this ticket's update is in flight, also after A→B→A.
  async function handleUpdate(requestId: string): Promise<void> {
    updatingIssueIdsRef.current.add(requestId);
    setIsUpdating(true);
    setActionError(undefined);
    try {
      await updateIssue(+requestId, {
        state: updateState || undefined,
        department: updateDepartment || undefined,
        clerk: updateClerk || undefined,
      });
      if (idRef.current !== requestId) return;
      loadIssue();
    } catch (e: unknown) {
      if (idRef.current !== requestId) return;
      setActionError(e instanceof Error ? e.message : 'Update failed');
    } finally {
      updatingIssueIdsRef.current.delete(requestId);
      if (idRef.current === requestId) setIsUpdating(false);
    }
  }

  // Accept hands the text to the composer of its own ticket, also when the clerk has moved on; Discard only records
  // the decision. A refused decision may still have been stored, so the server is read again before the buttons open;
  // when that fails too, the panel goes, since what it shows can no longer be trusted.
  function decideSuggestion(ticketId: string, item: SupportReplySuggestion, accept: boolean): void {
    suggestionLoadSeqRef.current += 1;
    setIsDeciding(true);
    setActionError(undefined);
    const end = recordDecision(ticketId, item, accept).finally(() => {
      decisionsInFlight.delete(ticketId);
      if (isTicketOnScreen(ticketId)) setIsDeciding(false);
    });
    decisionsInFlight.set(ticketId, { screen: isMountedRef, end });
  }

  function isTicketOnScreen(ticketId: string): boolean {
    return isMountedRef.current && idRef.current === ticketId;
  }

  // Answers the accepted text once the API has recorded it, undefined for every other outcome.
  async function recordDecision(
    ticketId: string,
    item: SupportReplySuggestion,
    accept: boolean,
  ): Promise<string | undefined> {
    try {
      if (accept) {
        await acceptReplySuggestion(+ticketId, item.messageId);
        if (isTicketOnScreen(ticketId)) setMessageText((prev) => appendText(prev, item.text));
        else writeDraft(ticketId, appendText(readDraft(ticketId), item.text));
      } else {
        await rejectReplySuggestion(+ticketId, item.messageId);
      }
      if (isTicketOnScreen(ticketId)) {
        suggestionLoadSeqRef.current += 1;
        setSuggestion(undefined);
      }
      return accept ? item.text : undefined;
    } catch (e: unknown) {
      if (!isTicketOnScreen(ticketId)) return undefined;
      const isRead = await loadSuggestionRef.current();
      if (!isTicketOnScreen(ticketId)) return undefined;
      if (!isRead) setSuggestion(undefined);
      setActionError(e instanceof Error ? e.message : 'Suggestion update failed');
      return undefined;
    }
  }

  async function handleSendMessage(): Promise<void> {
    if (!id || sendingIssueIdsRef.current.has(id) || isDeciding) return;
    if (insertsInFlightRef.current > 0) return;
    if (!messageText.trim() && selectedFiles.length === 0) return;
    // The API decides whether the text still holds placeholders; nothing is sent before it answered for this text.
    if (messageCheck && !messageCheck.error && blockedByPlaceholders(messageCheck.placeholders)) return;
    if (isLoadingAuthor) return;
    if (!messageAuthor) {
      setActionError(authorError ? staffNameLoadError(authorError) : STAFF_NAME_MISSING);
      return;
    }
    const sendIssueId = id;
    const draft = messageText;
    const files = selectedFiles;
    const author = messageAuthor;
    // The send is in flight from here on, also during a check again: a second Send or shortcut does nothing, and the
    // composer is disabled, so the text that is checked is exactly the text that is sent. Every early return below
    // releases the send for this ticket.
    sendingIssueIdsRef.current.add(sendIssueId);
    setIsSending(true);
    setActionError(undefined);
    const releaseSend = (): void => {
      sendingIssueIdsRef.current.delete(sendIssueId);
      if (idRef.current === sendIssueId) setIsSending(false);
    };
    // While the composer check is still pending (Send or the shortcut right after typing) and after a failed check, the
    // send checks exactly this text itself; a ticket switch during that check sends nothing.
    if (!messageCheck || messageCheck.error) {
      let placeholders: TemplatePlaceholder[];
      try {
        placeholders = await checkPlaceholders(draft);
      } catch (e: unknown) {
        releaseSend();
        if (idRef.current !== sendIssueId) return;
        const error = e instanceof Error ? e.message : 'Placeholder check failed';
        setCheckedMessage({ text: draft, placeholders: [], error });
        setActionError(error);
        return;
      }
      if (idRef.current !== sendIssueId) {
        releaseSend();
        return;
      }
      setCheckedMessage({ text: draft, placeholders });
      if (blockedByPlaceholders(placeholders)) {
        releaseSend();
        return;
      }
    }
    // The draft is dropped before the request, so a detour during the send cannot bring back text
    // that is already on its way. On failure, storage is always restored for this ticket; the
    // composer and error are restored only if the clerk is still on it.
    clearDraft();
    let sent = 0;
    try {
      const text = draft.trim() || undefined;

      if (files.length > 0) {
        for (let i = 0; i < files.length; i++) {
          const fileData = await toBase64(files[i]);
          const isLast = i === files.length - 1;
          await sendMessage(+sendIssueId, {
            author,
            message: isLast ? text : undefined,
            file: fileData,
            fileName: files[i].name,
          });
          sent += 1;
        }
      } else {
        await sendMessage(+sendIssueId, { author, message: text });
      }

      if (idRef.current !== sendIssueId) return;
      setSelectedFiles([]);
      clearFileInput();
      loadMessages();
    } catch (e: unknown) {
      writeDraft(sendIssueId, draft);
      if (idRef.current !== sendIssueId) return;
      if (files.length > 0) setSelectedFiles(files.slice(sent));
      setMessageText(draft);
      setActionError(e instanceof Error ? e.message : 'Send failed');
    } finally {
      releaseSend();
    }
  }

  // Names the placeholders the API found and blocks the send while there are any.
  function blockedByPlaceholders(placeholders: TemplatePlaceholder[]): boolean {
    if (placeholders.length === 0) return false;
    const keys = placeholders.map((t) => `$${t.key}`).join(', ');
    setActionError(
      `Senden nicht möglich – der Text enthält noch unausgefüllte Platzhalter: ${keys}. Bitte manuell korrigieren.`,
    );
    return true;
  }

  // Lets the same file be chosen again. The input is gone when a send finishes after the screen unmounted.
  function clearFileInput(): void {
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  // The API fills the template for this issue; when it needs a transaction of the customer, the clerk chooses one
  // first. A late answer for a ticket the clerk has left is dropped. While a send of this ticket is under way nothing
  // is inserted, and while an insert is under way Send waits, so a filled template is never lost behind a send.
  async function insertTemplate(ticketId: string, content: string, transactionId?: number): Promise<void> {
    const gen = requestGenRef.current;
    const issueId = +ticketId;
    setPendingTemplateContent(undefined);
    if (sendingIssueIdsRef.current.has(ticketId)) {
      setActionError('Vorlage nicht eingefügt – die Nachricht wird gerade gesendet. Bitte danach erneut einfügen.');
      return;
    }
    insertsInFlightRef.current += 1;
    setIsInsertingTemplate(true);
    try {
      const resolved = await resolveTemplate(content, { issueId }, transactionId);
      if (requestGenRef.current !== gen) return;
      if (resolved.requiresTransactionSelection) {
        setPendingTemplateContent(content);
        return;
      }
      setMessageText((prev) => (prev ? `${prev}\n${resolved.content}` : resolved.content));
    } catch (e: unknown) {
      if (requestGenRef.current !== gen) return;
      setActionError(e instanceof Error ? e.message : 'Failed to fill template');
    } finally {
      if (requestGenRef.current === gen) {
        insertsInFlightRef.current -= 1;
        setIsInsertingTemplate(insertsInFlightRef.current > 0);
      }
    }
  }

  async function openFile(uid: string, msg: SupportMessageInfo): Promise<void> {
    if (!msg.fileName) return;
    const gen = requestGenRef.current;
    const seq = ++filePreviewSeqRef.current;
    try {
      const { data } = await getMessageFile(uid, msg.id, 'View');
      if (requestGenRef.current !== gen || filePreviewSeqRef.current !== seq) return;
      if (!data || data.type !== 'Buffer' || !Array.isArray(data.data)) {
        setActionError('Invalid file type');
        return;
      }
      setFilePreview((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return undefined;
      });
      // The attachment is customer content: its bytes, not the declared type, decide the preview (SEC-073)
      setFilePreview({ ...createFilePreview(data.data), name: msg.fileName, messageId: msg.id });
    } catch (e: unknown) {
      if (requestGenRef.current !== gen || filePreviewSeqRef.current !== seq) return;
      setActionError(e instanceof Error ? e.message : 'Error loading file');
    }
  }

  async function downloadPreview(uid: string): Promise<void> {
    if (!filePreview) return;
    const gen = requestGenRef.current;
    try {
      const { data, contentType } = await getMessageFile(uid, filePreview.messageId, 'Download');
      if (requestGenRef.current !== gen) return;
      if (!data || data.type !== 'Buffer' || !Array.isArray(data.data)) {
        setActionError('Invalid file type');
        return;
      }
      saveBufferedFile(data, contentType, filePreview.name);
    } catch (e: unknown) {
      if (requestGenRef.current !== gen) return;
      setActionError(e instanceof Error ? e.message : 'Error downloading file');
    }
  }

  useEffect(() => {
    return () => {
      if (filePreview?.url) URL.revokeObjectURL(filePreview.url);
    };
  }, [filePreview]);

  // The placeholders the API finds in the composer text, checked after a short pause for every text the clerk could
  // send. A blank text sends no message text, so there is nothing to check; a send while the check of the current text
  // is pending checks that text itself before it sends.
  const [checkedMessage, setCheckedMessage] = useState<MessageCheck>();
  useEffect(() => {
    if (!messageText.trim()) return;
    let current = true;
    const timer = setTimeout(() => {
      checkPlaceholders(messageText)
        .then((placeholders) => current && setCheckedMessage({ text: messageText, placeholders }))
        .catch(
          (e: unknown) =>
            current &&
            setCheckedMessage({
              text: messageText,
              placeholders: [],
              error: e instanceof Error ? e.message : 'Placeholder check failed',
            }),
        );
    }, PLACEHOLDER_CHECK_DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [messageText, checkPlaceholders]);
  const messageCheck: MessageCheck | undefined = !messageText.trim()
    ? { text: messageText, placeholders: [] }
    : checkedMessage?.text === messageText
      ? checkedMessage
      : undefined;
  const unresolvedInMessage = messageCheck?.placeholders ?? [];

  if (id && issueData && issueData.id !== +id) return <StyledLoadingSpinner size={SpinnerSize.LG} />;
  if (loadError && loadErrorTicketIdRef.current === id) return <ErrorHint message={loadError} />;
  if (isLoading || !issueData || !id) return <StyledLoadingSpinner size={SpinnerSize.LG} />;

  return (
    <div ref={containerRef} className="w-full flex text-left">
      <div style={{ width: `${splitPercent}%` }} className="flex flex-col gap-6 min-w-0 pr-2">
        {actionError && <ErrorHint message={actionError} />}
        {/* Info Panels - Row 1: Issue + Account */}
        <div className="flex gap-4 flex-wrap">
          <InfoPanel title="Issue Details">
            <InfoRow label="ID" value={String(issueData.id)} mono />
            <InfoRow label="UID" value={issueData.uid} mono />
            <InfoRow label="Name" value={issueData.name} />
            <InfoRow label="Type" value={translate('screens/support', typeLabel(issueData.type))} />
            <InfoRow label="Reason" value={translate('screens/support', reasonLabel(issueData.reason))} />
            <InfoRow label="State" value={statusBadge(issueData.state)} />
            <InfoRow label="Department" value={issueData.department ?? '-'} />
            <InfoRow label="Created" value={formatDateTime(issueData.created)} />
          </InfoPanel>

          <InfoPanel title="Account Data">
            <InfoRow
              label="UserData ID"
              value={
                <button
                  className="text-dfxBlue-400 underline hover:text-dfxBlue-800"
                  onClick={() =>
                    navigate(`${canAccessCompliance ? '/compliance' : '/support'}/user/${issueData.account.id}`)
                  }
                >
                  {issueData.account.id}
                </button>
              }
            />
            <InfoRow label="Status" value={statusBadge(issueData.account.status)} />
            <InfoRow label="Verified Name" value={issueData.account.verifiedName ?? '-'} />
            <InfoRow
              label="DFX Name"
              value={
                <>
                  <VipStar isVipCustomer={issueData.account.isVipCustomer} />
                  {issueData.account.completeName ?? '-'}
                </>
              }
            />
            <InfoRow label="Account Type" value={issueData.account.accountType ?? '-'} />
            <InfoRow label="KYC Level" value={String(issueData.account.kycLevel)} />
            <InfoRow
              label="Deposit Limit"
              value={
                issueData.account.depositLimit != null ? `${issueData.account.depositLimit.toLocaleString()} CHF` : '-'
              }
            />
            <InfoRow label="Annual Volume" value={`${issueData.account.annualVolume.toLocaleString()} CHF`} />
            <InfoRow label="KYC Hash" value={issueData.account.kycHash} mono />
            <InfoRow label="Country" value={issueData.account.country?.name ?? '-'} />
            <InfoRow
              label="Language"
              value={
                issueData.account.language?.name
                  ? `${issueData.account.language.name}${issueData.account.language.symbol ? ` (${issueData.account.language.symbol})` : ''}`
                  : '-'
              }
            />
            {!!issueData.account.customerOrigins?.length && (
              <InfoRow
                label={translate('screens/support', 'Origin')}
                value={issueData.account.customerOrigins.join(', ')}
              />
            )}
            {isComplianceDept && (
              <tr>
                <td className="pr-4 py-1 font-medium whitespace-nowrap text-sm">Compliance:</td>
                <td className="py-1">
                  <button
                    className="text-xs text-dfxBlue-400 underline hover:text-dfxBlue-800"
                    onClick={() => navigate(`/compliance/user/${issueData.account.id}`)}
                  >
                    Open User
                  </button>
                </td>
              </tr>
            )}
          </InfoPanel>
        </div>

        {/* Info Panels - Row 2: Transaction + Missing + Limit */}
        {(issueData.transaction || issueData.transactionMissing || issueData.limitRequest) && (
          <div className="flex gap-4 flex-wrap">
            {issueData.transaction && (
              <InfoPanel title="Transaction">
                <InfoRow label="ID" value={String(issueData.transaction.id)} />
                <InfoRow label="Source Type" value={issueData.transaction.sourceType} />
                <InfoRow label="Type" value={issueData.transaction.type} />
                {issueData.transaction.amlCheck && (
                  <InfoRow label="AML Check" value={statusBadge(issueData.transaction.amlCheck)} />
                )}
                {issueData.transaction.amlReason && (
                  <InfoRow label="AML Reason" value={issueData.transaction.amlReason} />
                )}
                {issueData.transaction.comment && <InfoRow label="Comment" value={issueData.transaction.comment} />}
                {issueData.transaction.inputAmount != null && (
                  <InfoRow
                    label="Input"
                    value={`${issueData.transaction.inputAmount} ${issueData.transaction.inputAsset ?? ''}`}
                  />
                )}
                {issueData.transaction.outputAmount != null && (
                  <InfoRow
                    label="Output"
                    value={`${issueData.transaction.outputAmount} ${issueData.transaction.outputAsset ?? ''}`}
                  />
                )}
                {issueData.transaction.wallet && <InfoRow label="Wallet" value={issueData.transaction.wallet.name} />}
                {issueData.transaction.isComplete != null && (
                  <InfoRow label="Complete" value={issueData.transaction.isComplete ? 'Yes' : 'No'} />
                )}
              </InfoPanel>
            )}

            {issueData.transactionMissing && (
              <InfoPanel title="Transaction Missing">
                {issueData.transactionMissing.senderIban && (
                  <InfoRow label="Sender IBAN" value={issueData.transactionMissing.senderIban} mono />
                )}
                {issueData.transactionMissing.receiverIban && (
                  <InfoRow label="Receiver IBAN" value={issueData.transactionMissing.receiverIban} mono />
                )}
                {issueData.transactionMissing.date && (
                  <InfoRow label="Date" value={formatDateTime(issueData.transactionMissing.date)} />
                )}
              </InfoPanel>
            )}

            {issueData.limitRequest && (
              <InfoPanel title="Limit Request">
                <InfoRow label="Requested" value={`${issueData.limitRequest.limit.toLocaleString()} CHF`} />
                {issueData.limitRequest.acceptedLimit != null && (
                  <InfoRow label="Accepted" value={`${issueData.limitRequest.acceptedLimit.toLocaleString()} CHF`} />
                )}
                <InfoRow label="Fund Origin" value={issueData.limitRequest.fundOrigin} />
                {issueData.limitRequest.fundOriginText && (
                  <InfoRow label="Fund Origin Details" value={issueData.limitRequest.fundOriginText} />
                )}
                <InfoRow label="Investment Date" value={issueData.limitRequest.investmentDate} />
                {issueData.limitRequest.decision && (
                  <InfoRow label="Decision" value={statusBadge(issueData.limitRequest.decision)} />
                )}
              </InfoPanel>
            )}
          </div>
        )}

        {/* Limit Request decision — the compliance endpoints behind it (userData, limitRequest) are
            Compliance-gated, so a Support-role clerk would only earn a 403 from the buttons. Once the
            decision is final the API refuses to change it, and the form drops to filing a note or a
            document: that is how a decision whose report or note failed halfway gets completed, and how
            a document arriving later still reaches the file. */}
        {issueData.limitRequest && canAccessCompliance && (
          <div className="bg-white rounded-lg shadow-sm p-4">
            <LimitRequestDecisionForm
              limitRequestId={issueData.limitRequest.id}
              userDataId={issueData.account.id}
              requestedLimit={issueData.limitRequest.limit}
              fundOrigin={issueData.limitRequest.fundOrigin}
              investmentDate={issueData.limitRequest.investmentDate}
              currentDepositLimit={issueData.account.depositLimit}
              decidedAs={
                (LimitRequestFinalDecisions as readonly string[]).includes(issueData.limitRequest.decision ?? '')
                  ? issueData.limitRequest.decision
                  : undefined
              }
              onDecided={loadIssue}
            />
          </div>
        )}

        {/* Update Controls */}
        <div className="bg-white rounded-lg shadow-sm p-4">
          <h2 className="text-dfxGray-700 mb-3">Update Issue</h2>
          <div className="flex gap-3 flex-wrap items-end">
            <div className="flex flex-col gap-1">
              <label className="text-xs text-dfxGray-700">State</label>
              <select
                className="px-2 py-1.5 text-xs border border-dfxGray-400 rounded bg-white text-dfxBlue-800 min-w-[130px]"
                value={updateState}
                onChange={(e) => setUpdateState(e.target.value)}
              >
                {Object.values(SupportIssueInternalState).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-dfxGray-700">Department</label>
              <select
                className="px-2 py-1.5 text-xs border border-dfxGray-400 rounded bg-white text-dfxBlue-800 min-w-[130px]"
                value={updateDepartment}
                onChange={(e) => setUpdateDepartment(e.target.value)}
              >
                {!issueData.department && <option value="">-</option>}
                {ASSIGNABLE_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-dfxGray-700">Clerk</label>
              <select
                className="px-2 py-1.5 text-xs border border-dfxGray-400 rounded bg-white text-dfxBlue-800 min-w-[130px]"
                value={updateClerk}
                onChange={(e) => setUpdateClerk(e.target.value)}
              >
                {!issueData.clerk && <option value="">-</option>}
                {updateClerk && !clerks.includes(updateClerk) && (
                  <option key={updateClerk} value={updateClerk}>
                    {updateClerk}
                  </option>
                )}
                {clerks.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <button
              className="px-4 py-1.5 bg-dfxBlue-400 text-white rounded text-xs hover:bg-dfxBlue-800 transition-colors disabled:opacity-50"
              onClick={() => handleUpdate(id)}
              disabled={isUpdating}
            >
              {isUpdating ? 'Updating...' : 'Update'}
            </button>
            <TicketNotePanel
              key={id}
              userDataId={issueData.account.id}
              issueId={+id}
              draft={noteDraft}
              onDraftChange={(next) => {
                // Stale onCreated from another ticket (or an A→B→A round-trip) must not wipe a newer draft.
                if (next === undefined && noteGenRef.current !== noteGenAtRender) return;
                setNoteDraft(next);
              }}
            />
          </div>
        </div>

        {/* Messages / Chat */}
        <div className="bg-white rounded-lg shadow-sm p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-dfxGray-700">Messages ({messages.length})</h2>
            {pendingCount > 0 && (
              <button
                className="px-3 py-1 text-xs text-white bg-dfxRed-100 rounded-full hover:bg-dfxRed-150 transition-colors"
                onClick={() => loadMessages()}
              >
                {pendingCount} new {pendingCount === 1 ? 'message' : 'messages'} — load
              </button>
            )}
          </div>
          <div
            ref={messagesContainerRef}
            className="flex flex-col gap-2 max-h-[40vh] overflow-auto mb-4 p-2 scroll-shadow"
          >
            <SupportMessageList
              key={id}
              messages={messages}
              onOpenFile={(msg) => openFile(issueData.uid, msg as SupportMessageInfo)}
            />
          </div>

          {id && canHandleReplySuggestions && suggestion && (
            <ReplySuggestionPanel
              suggestion={suggestion}
              isBusy={isDeciding || isSending}
              onAccept={() => decideSuggestion(id, suggestion, true)}
              onDiscard={() => decideSuggestion(id, suggestion, false)}
            />
          )}

          {/* Message Input */}
          {selectedFiles.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {selectedFiles.map((file, i) => (
                <div
                  key={i}
                  className="flex items-center gap-1 px-2 py-1 bg-dfxGray-300 rounded text-xs text-dfxBlue-800"
                >
                  <span className="truncate max-w-[150px]">{file.name}</span>
                  <button
                    className="text-dfxGray-700 hover:text-dfxRed-100"
                    onClick={() => {
                      setSelectedFiles((prev) => prev.filter((_, idx) => idx !== i));
                      clearFileInput();
                    }}
                  >
                    &times;
                  </button>
                </div>
              ))}
            </div>
          )}
          {!isLoadingAuthor && !messageAuthor && (
            <ErrorHint message={authorError ? staffNameLoadError(authorError) : STAFF_NAME_MISSING} />
          )}
          <div className="flex gap-2 items-start">
            <input
              type="file"
              multiple
              ref={fileInputRef}
              className="hidden"
              onChange={(e) => setSelectedFiles((prev) => [...prev, ...Array.from(e.target.files ?? [])])}
            />
            <button
              className="px-2 py-2 text-dfxGray-700 hover:text-dfxBlue-800 transition-colors"
              onClick={() => fileInputRef.current?.click()}
              title="Attach file"
              disabled={isSending}
            >
              &#128206;
            </button>
            <button
              className="px-2 py-2 text-dfxGray-700 hover:text-dfxBlue-800 transition-colors disabled:opacity-30"
              onClick={() => void openTemplatePicker(issueData.account.id)}
              disabled={isUserDataLoading || isSending}
              title={isUserDataLoading ? 'Lade Userdaten...' : 'Vorlage einfügen'}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect width="18" height="7" x="3" y="3" rx="1" />
                <rect width="9" height="7" x="3" y="14" rx="1" />
                <rect width="5" height="7" x="16" y="14" rx="1" />
              </svg>
            </button>
            <textarea
              className="flex-1 px-3 py-2 text-sm border border-dfxGray-400 rounded bg-white text-dfxBlue-800 resize-y min-h-[40px] max-h-[300px]"
              value={messageText}
              rows={Math.min(8, Math.max(1, messageText.split('\n').length))}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder="Type a message... (Enter = neue Zeile, Cmd/Ctrl+Enter = senden)"
              disabled={isSending}
              onKeyDown={(e) => {
                if (isSendShortcut(e)) {
                  e.preventDefault();
                  handleSendMessage();
                }
              }}
            />
            <span className="px-2 py-2 text-xs text-dfxBlue-800 whitespace-nowrap" title="Author">
              {isLoadingAuthor ? '…' : (messageAuthor ?? '—')}
            </span>
            <button
              className="px-4 py-2 bg-dfxBlue-400 text-white rounded text-sm hover:bg-dfxBlue-800 transition-colors disabled:opacity-50"
              onClick={() => handleSendMessage()}
              disabled={
                isSending ||
                isDeciding ||
                isInsertingTemplate ||
                isLoadingAuthor ||
                !messageAuthor ||
                (!messageText.trim() && selectedFiles.length === 0) ||
                unresolvedInMessage.length > 0
              }
              title={
                unresolvedInMessage.length > 0
                  ? `Text enthält noch Platzhalter: ${unresolvedInMessage.map((t) => `$${t.key}`).join(', ')} – bitte manuell korrigieren.`
                  : undefined
              }
            >
              {isSending ? '...' : 'Send'}
            </button>
          </div>
          {unresolvedInMessage.length > 0 ? (
            <div className="text-xs text-dfxRed-150 mt-1">
              Der Text enthält noch Platzhalter:{' '}
              {unresolvedInMessage.map((t) => (
                <span key={t.key} className="font-mono">
                  ${t.key}{' '}
                </span>
              ))}
              – bitte mit konkreten Werten ersetzen, bevor du sendest.
            </div>
          ) : (
            <div className="text-xs text-dfxGray-700 mt-1">
              Customer will be notified by email when you send a message.
            </div>
          )}
        </div>
      </div>

      {/* Draggable Splitter */}
      <div className="w-1.5 cursor-col-resize flex-shrink-0 group flex items-stretch" onMouseDown={handleSplitDrag}>
        <div className="w-0.5 mx-auto bg-dfxGray-400 group-hover:bg-dfxBlue-400 transition-colors rounded-full" />
      </div>

      {/* File Preview - always visible, sticky right */}
      <div style={{ width: `${100 - splitPercent}%` }} className="min-w-0 sticky top-4 self-start pl-2">
        <FilePreviewPanel
          preview={filePreview}
          label="File Preview"
          onClose={() => {
            if (filePreview?.url) URL.revokeObjectURL(filePreview.url);
            setFilePreview(undefined);
          }}
          onDownload={() => downloadPreview(issueData.uid)}
        />
      </div>

      <TemplatePickerModal
        isOpen={templatePickerOpen}
        context={{
          target: { issueId: issueData.id },
          transactions: userTransactions,
          languageSymbol: issueData.account.language?.symbol,
        }}
        onClose={() => setTemplatePickerOpen(false)}
        onInsert={(content) => void insertTemplate(id, content)}
      />

      <TemplateArrayPickerModal
        isOpen={pendingTemplateContent != null}
        transactions={userTransactions}
        onSelect={(transactionId) =>
          pendingTemplateContent != null && void insertTemplate(id, pendingTemplateContent, transactionId)
        }
        onCancel={() => setPendingTemplateContent(undefined)}
      />
    </div>
  );
}
