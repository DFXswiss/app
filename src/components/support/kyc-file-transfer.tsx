import { useRef, useState, useSyncExternalStore } from 'react';
import { useParams } from 'react-router-dom';
import { useSessionUser } from 'src/contexts/session-user.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useSupportDashboard } from 'src/hooks/support-dashboard.hook';
import { staffSessionCapabilities } from 'src/util/staff-action-capability.util';

// Survives unmount: ticket switch remounts this component (`key={id}` + spinner), and a PUT
// started on A must still block a second transfer after A→B→A. Notify so a remount during the
// PUT re-renders when the Sets change (disabled Transfer → "In KYC file", or enabled again).
const kycTransferInFlight = new Set<string>();
const kycTransferDone = new Set<string>();

const kycTransferListeners = new Set<() => void>();

function kycTransferSnapshot(): string {
  return `${[...kycTransferInFlight].join(',')}|${[...kycTransferDone].join(',')}`;
}

function kycTransferNotify(): void {
  kycTransferListeners.forEach((listener) => listener());
}

function subscribeKycTransfer(listener: () => void): () => void {
  kycTransferListeners.add(listener);
  return () => {
    kycTransferListeners.delete(listener);
  };
}

export function resetKycTransfers(): void {
  kycTransferInFlight.clear();
  kycTransferDone.clear();
  kycTransferNotify();
}

// What the KYC file accepts (`KycDocumentService.isPermittedFileType`). Anything else
// stays in the ticket; the customer has to resend it as PDF.
const TRANSFERABLE_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png'];

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };

// Mirrors SupportKycFileService.toKycFileName: the descriptive part of the stored
// file name is the title, made file-safe. Shown as a preview so the clerk sees what the file will be
// called before the (write-once) transfer.
export function toKycFileSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => UMLAUTS[c])
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

interface KycFileTransferMessage {
  id?: number;
  fileName?: string;
  kycFileId?: number;
  kycFileName?: string;
}

// "Transfer to KYC file" for one support attachment: a title, a preview of the resulting name, one
// click. Renders nothing for messages without an attachment, outside a ticket route, or for roles the
// API would refuse anyway; a transferred attachment shows the name it got in the KYC file instead.
export function KycFileTransfer({ message }: { message: KycFileTransferMessage }): JSX.Element | null {
  // The API decides who may use PUT support/issue/:id/message/:messageId/kycFile (capabilities of the session's user).
  const { user: staffUser } = useSessionUser();
  const { id: routeIssueId } = useParams();
  const { translate } = useSettingsContext();
  const { transferMessageFileToKycFile } = useSupportDashboard();

  const [isEditing, setIsEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const [kycFile, setKycFile] = useState<{ id?: number; name?: string }>();
  const boundIssueIdRef = useRef<string | undefined>(undefined);
  useSyncExternalStore(subscribeKycTransfer, kycTransferSnapshot, kycTransferSnapshot);

  // Freeze the ticket id at first render. After client-side navigation the first paint can still
  // show the previous ticket's messages while useParams().id already points at the new ticket.
  if (boundIssueIdRef.current === undefined) boundIssueIdRef.current = routeIssueId;

  const { id: messageId, fileName } = message;
  const boundIssueId = boundIssueIdRef.current;
  if (
    !boundIssueId ||
    routeIssueId !== boundIssueId ||
    messageId == null ||
    !fileName ||
    !staffSessionCapabilities(staffUser).canTransferMessageFileToKycFile
  )
    return null;
  // Narrowed copies for the submit closure (control-flow narrowing does not reach into it).
  const transferIssueId: string = boundIssueId;
  const transferMessageId: number = messageId;
  const transferKey = `${transferIssueId}:${transferMessageId}`;

  const transferred =
    kycFile ?? (message.kycFileId != null ? { id: message.kycFileId, name: message.kycFileName } : undefined);
  if (transferred)
    return (
      <div className="text-xs mt-1 text-dfxGray-700">
        {translate('screens/support', 'In KYC file')}: {transferred.name ?? transferred.id}
      </div>
    );
  if (kycTransferDone.has(transferKey))
    return (
      <div className="text-xs mt-1 text-dfxGray-700">
        {translate('screens/support', 'In KYC file')}
        {message.kycFileName ? `: ${message.kycFileName}` : ''}
      </div>
    );

  const extension = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase() : '';
  if (!TRANSFERABLE_EXTENSIONS.includes(extension))
    return (
      <div className="text-xs mt-1 text-dfxGray-700">
        {translate('screens/support', 'Only PDF, JPG or PNG files can be transferred to the KYC file')}
      </div>
    );

  const inFlight = kycTransferInFlight.has(transferKey);

  if (!isEditing)
    return (
      <button
        className="text-xs mt-1 ml-3 text-dfxBlue-400 underline hover:text-dfxBlue-800 disabled:opacity-50"
        disabled={inFlight}
        onClick={(e) => {
          e.stopPropagation();
          setIsEditing(true);
        }}
      >
        {translate('screens/support', 'Transfer to KYC file')}
      </button>
    );

  const slug = toKycFileSlug(title);

  async function handleSubmit(): Promise<void> {
    if (kycTransferInFlight.has(transferKey) || !slug) return;
    kycTransferInFlight.add(transferKey);
    kycTransferNotify();
    setIsSubmitting(true);
    setError(undefined);
    try {
      const result = await transferMessageFileToKycFile(transferIssueId, transferMessageId, title.trim());
      kycTransferDone.add(transferKey);
      kycTransferNotify();
      setKycFile({ id: result.kycFileId, name: result.kycFileName });
      setIsEditing(false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : translate('screens/support', 'Failed to transfer file'));
    } finally {
      kycTransferInFlight.delete(transferKey);
      kycTransferNotify();
      setIsSubmitting(false);
    }
  }

  return (
    <div className="mt-2 flex flex-col gap-1" onClick={(e) => e.stopPropagation()}>
      <input
        className="px-2 py-1 text-xs border border-dfxGray-400 rounded bg-white text-dfxBlue-800"
        placeholder={translate('screens/support', 'Document title')}
        value={title}
        maxLength={80}
        disabled={isSubmitting}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void handleSubmit();
        }}
      />
      <div className="text-xs text-dfxGray-700">
        {translate('screens/support', 'Stored as')}: {slug ? `${slug}.${extension}` : '-'} (
        {translate('screens/support', 'Date and customer number are added automatically')})
      </div>
      {error && <div className="text-xs text-dfxRed-100">{error}</div>}
      <div className="flex gap-2">
        <button
          className="px-2 py-1 text-xs text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded disabled:opacity-50"
          disabled={isSubmitting || !slug}
          onClick={() => void handleSubmit()}
        >
          {isSubmitting ? `${translate('general/actions', 'Loading')}…` : translate('general/actions', 'Save')}
        </button>
        <button
          className="px-2 py-1 text-xs text-dfxBlue-800 border border-dfxGray-400 rounded disabled:opacity-50"
          disabled={isSubmitting}
          onClick={() => {
            setIsEditing(false);
            setError(undefined);
          }}
        >
          {translate('general/actions', 'Cancel')}
        </button>
      </div>
    </div>
  );
}
