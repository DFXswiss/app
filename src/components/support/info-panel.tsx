import { useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { CustomerAuthor } from 'src/hooks/support-dashboard.hook';
import { formatDateTime } from 'src/util/compliance-helpers';
import { KycFileTransfer } from './kyc-file-transfer';
import type { JSX } from 'react';

// Presentational info/chat building blocks, extracted verbatim from support-dashboard-issue.screen.tsx so both the
// DFX support-issue screen and the read-only RealUnit compliance/support screens can share them. InfoPanel/InfoRow/
// LinkedText are pure. SupportMessageList is the read-only message thread (no composer), split out so the read-only
// compliance dossier can render a chat WITHOUT the staff reply controls.

export function InfoPanel({ title, children }: { title: string; children: React.ReactNode }): JSX.Element {
  return (
    <div className="bg-white rounded-lg shadow-sm p-4 flex-1 min-w-[250px]">
      <h2 className="text-dfxGray-700 mb-3">{title}</h2>
      <table className="text-sm text-dfxBlue-800 text-left">
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function InfoRow({
  label,
  value,
  mono,
}: {
  label: string;
  value: string | JSX.Element;
  mono?: boolean;
}): JSX.Element {
  return (
    <tr>
      {/* The label cannot be selected, so a copied value never carries the label cell. Mono values
          (ids, hashes, IBANs) are copied as a whole: one click selects the entire value. */}
      <td className="pr-4 py-1 font-medium whitespace-nowrap text-sm select-none">{label}:</td>
      <td className={`py-1 text-sm break-all ${mono ? 'font-mono select-all' : ''}`}>{value}</td>
    </tr>
  );
}

export const URL_PATTERN = /https?:\/\/[^\s]+/;

export function LinkedText({ text }: { text: string }): JSX.Element {
  const parts = text.split(new RegExp(`(${URL_PATTERN.source})`, 'g'));
  return (
    <>
      {parts.map((part, i) =>
        URL_PATTERN.test(part) ? (
          <a
            key={i}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="text-dfxBlue-400 underline hover:text-dfxBlue-800 break-all"
          >
            {part}
          </a>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

// A single support message. `id`/`fileName` are optional so the reduced RealUnit compliance dossier (whose message
// slices carry only author/message/created) can render the same thread without file attachments.
export interface SupportMessageListItem {
  id?: number;
  author: string;
  message?: string;
  fileName?: string;
  created: string;
  origin?: 'InApp' | 'Email';
  kycFileId?: number;
  kycFileName?: string;
}

// Read-only message thread (bubbles), no composer. `onOpenFile` is optional: when omitted, file links are not
// rendered (read-only dossier). The "transfer to KYC file" action is a pathname opt-in: it only renders on the
// DFX staff ticket detail route (`/support/dashboard/issue/`), never on a RealUnit path, so writable RealUnit
// tickets can keep file links without inheriting the DFX KYC-file transfer. Ordering mirrors the DFX
// support-issue screen (by message id) and falls back to the created timestamp when ids are absent, so a DFX
// thread renders byte-for-byte identically to before extraction.
export function SupportMessageList({
  messages,
  onOpenFile,
}: {
  messages: SupportMessageListItem[];
  onOpenFile?: (msg: SupportMessageListItem) => void;
}): JSX.Element {
  const { pathname } = useLocation();
  const onDfxStaffTicket = pathname.includes('/support/dashboard/issue/') && !pathname.includes('realunit');
  // The staff-issue screen does not remount on :id change. Until the parent replaces `messages`,
  // hide the previous ticket's thread so Transfer cannot PUT against the new route id.
  const pathAtMessages = useRef(pathname);
  const messagesRef = useRef(messages);
  if (messagesRef.current !== messages) {
    messagesRef.current = messages;
    pathAtMessages.current = pathname;
  }
  const visibleMessages = pathAtMessages.current === pathname ? messages : [];
  const sorted = [...visibleMessages].sort(
    (a, b) => (a.id ?? 0) - (b.id ?? 0) || new Date(a.created).getTime() - new Date(b.created).getTime(),
  );

  return (
    <>
      {sorted.map((msg, index) => {
        const isCustomer = msg.author === CustomerAuthor;
        return (
          <div key={msg.id ?? index} className={`flex ${isCustomer ? 'justify-start' : 'justify-end'}`}>
            <div
              className={`max-w-[70%] rounded-lg p-3 ${
                isCustomer
                  ? 'bg-dfxGray-300 text-dfxBlue-800'
                  : 'bg-dfxBlue-800/10 text-dfxBlue-800 border border-dfxBlue-800/20'
              }`}
            >
              <div className="flex justify-between items-center gap-4 mb-1">
                <div className="flex items-center gap-1">
                  <span className="text-xs font-medium">{msg.author}</span>
                  {isCustomer && (msg.origin === 'Email' || msg.origin === 'InApp') && (
                    <span className="text-xs px-1 rounded border border-dfxGray-400">
                      {msg.origin === 'Email' ? 'E-Mail' : 'In-App'}
                    </span>
                  )}
                </div>
                <span className="text-xs opacity-70">{formatDateTime(msg.created)}</span>
              </div>
              <div className="text-sm whitespace-pre-wrap break-words">
                {msg.message ? <LinkedText text={msg.message} /> : '-'}
              </div>
              {msg.fileName && onOpenFile && (
                <button
                  className="text-xs mt-1 text-dfxBlue-400 underline hover:text-dfxBlue-800"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenFile(msg);
                  }}
                >
                  {msg.fileName}
                </button>
              )}
              {onDfxStaffTicket && onOpenFile && msg.fileName && <KycFileTransfer message={msg} />}
            </div>
          </div>
        );
      })}
    </>
  );
}
