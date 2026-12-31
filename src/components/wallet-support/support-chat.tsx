import { SupportMessage, SupportMessageStatus, useSupportChatContext } from '@dfx.swiss/react';
import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react';
import { IssueTypeLabels } from '../../config/labels';
import { useSettingsContext } from '../../contexts/settings.context';
import {
  SUPPORT_FILE_ACCEPT,
  SUPPORT_MESSAGE_MAX_LENGTH,
  isClosedTicket,
  supportAttachments,
} from '../../hooks/support-ticket.hook';
import { formatSwissTime, toBase64 } from '../../util/utils';
import type { WalletSupportActions } from '../home/wallet/passkey-desk';
import { useSendPageStep } from '../home/wallet/passkey-wallet-page';
import { chosenTicket, ticketSeen } from './support-memory';
import type { SupportReads } from './support-reads';
import {
  SUPPORT_BUTTON_SECOND,
  SUPPORT_COMPOSER,
  SUPPORT_DANGER,
  SUPPORT_ERROR,
  SUPPORT_ICON_BUTTON,
  SUPPORT_ICONS,
  SupportBadge,
  SupportFrame,
  SupportPlaceholderRows,
  SupportSvg,
} from './support-parts';

type LoadState = 'loading' | 'failed' | 'loaded';

// How close to the end the customer must be for a new message to scroll the chat (reading further up, it stays).
const STICK_DISTANCE_PX = 80;

function fromCustomer(message: SupportMessage): boolean {
  return !message.author || message.author === 'Customer';
}

function dayKey(value: Date): string {
  const date = new Date(value);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

// /wallet/support/ticket: the chat of the ticket the list or the form chose (support-memory.ts). Without one (a reload,
// a link) the list takes this page's place. While the chat is open, the SDK asks the DFX API for new messages.
export default function SupportChat({
  actions,
  reads,
}: {
  actions: WalletSupportActions;
  reads: SupportReads;
}): JSX.Element {
  const [chosen] = useState(() => chosenTicket(actions.account));

  useEffect(() => {
    if (!chosen) actions.replace('support', false);
  }, []);

  if (!chosen) return <SupportFrame>{null}</SupportFrame>;
  return <SupportTicketChat uid={chosen.uid} sentTo={chosen.sentTo} account={actions.account} reads={reads} />;
}

// `sentTo`: the ticket was just sent, and the support's answer goes to this address (named by the page that sent it).
// `reads`: the first read of the ticket is the one the slot started.
function SupportTicketChat({
  uid,
  sentTo,
  account,
  reads,
}: {
  uid: string;
  sentTo?: string;
  account: string;
  reads: SupportReads;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, args?: Record<string, string>) => translate('screens/home', key, args);
  const ts = (key: string) => translate('screens/support', key);
  const { supportIssue, loadSupportIssue, submitMessage, retryMessage, loadFileData, setSync } =
    useSupportChatContext();
  const pageStep = useSendPageStep();
  const [load, setLoad] = useState<LoadState>('loading');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File>();
  const [fileError, setFileError] = useState(false);
  const [sendError, setSendError] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);
  // A send with a file: the ids of the messages shown at Send, until the SDK shows this send's message (it reads the
  // file first). The file name cannot tell that message: the DFX API stores and answers it stamped, and a settle takes
  // the API's name and id into the message.
  const [reading, setReading] = useState<{ ids: Set<number> }>();
  // The newest pick of a file: a check that a later pick or a Send overtook drops its result.
  const pick = useRef(0);
  const mounted = useRef(false);
  // The messages shown before: a new one from the support is announced to a screen reader.
  const known = useRef<Set<number> | undefined>(undefined);
  // The messages of the ticket as it was loaded. A message of the customer that the DFX API took after that opens a
  // closed ticket again (the API sets it back to pending); the SDK's sync reads only messages, never the state.
  const loaded = useRef<Set<number> | undefined>(undefined);
  const [reopened, setReopened] = useState(false);

  // Only the chosen ticket shows: an issue the SDK still holds from an earlier visit (another uid) never does.
  const issue = supportIssue?.uid === uid ? supportIssue : undefined;
  const shown = load === 'loaded' && issue !== undefined;
  const closed = issue !== undefined && isClosedTicket(issue.state) && !reopened;
  // While a message of the customer is on its way, the page holds its way back, so a refusal (Not sent, with Try again)
  // is never left behind unseen. The SDK's submitMessage resolves as soon as it has started the request, before the DFX
  // API answers: the SDK shows the message at once as Sent (a negative id) and settles it later to Received or Failed,
  // so the hold follows that state of the shown ticket. A message with a file shows only once the SDK has read the
  // file: from Send until then, `reading` holds the page. Try again holds through the same Sent state: the SDK's
  // prepareRetry marks the message Sent again at once, before its request starts.
  const onItsWay = (issue?.messages ?? []).some(
    (message) => fromCustomer(message) && message.id < 0 && message.status === SupportMessageStatus.SENT,
  );
  const holding = onItsWay || reading !== undefined;
  // While the page reads the file of a Send (text and file still in the input line), the input line waits, as the form
  // does while it sends: a second click cannot send the same message twice.
  const readingFile = reading !== undefined && file !== undefined;

  // Try again shows only after an answer, so no two loads of one chat overlap; an answer after the chat was left changes
  // nothing (React drops the state of an unmounted page).
  function open(request: Promise<void>): void {
    setLoad('loading');
    request.then(
      () => setLoad('loaded'),
      () => setLoad('failed'),
    );
  }

  useEffect(() => {
    mounted.current = true;
    open(reads.take('ticket', () => loadSupportIssue(uid)));
    // New messages are asked for only while this chat is open.
    setSync(true);
    return () => {
      mounted.current = false;
      setSync(false);
      pageStep?.name(undefined);
      pageStep?.setBusy?.(false);
      ticketSeen(account);
    };
  }, []);

  useEffect(() => {
    pageStep?.setBusy?.(holding);
  }, [holding]);

  // Try again of a message not sent: the SDK marks it Sent again and resolves once the DFX API answered.
  function retry(messageId: number): void {
    void retryMessage(messageId);
  }

  useEffect(() => {
    if (!issue) return;
    pageStep?.name(
      ts(IssueTypeLabels[issue.type]),
      <SupportBadge inBar closed={closed} label={t(closed ? 'Completed' : 'Open')} />,
    );
  }, [issue?.type, closed]);

  const messages = shown ? issue.messages : [];

  // The message sent with a file shows: a message of the customer with a negative id that was not shown at Send, the
  // id the SDK gives each new message it shows (getNextUnsettledMessageId); the hold of the messages takes over. Nothing
  // else brings such an id: an earlier message that settles takes the API's (positive) id, the sync brings messages with
  // the API's ids (and drops the SDK's copy of one it brings), and Try again keeps the id of its message. The SDK shows
  // the message before it starts its request, so the page sees it with that id before any answer settles it.
  useEffect(() => {
    if (!reading) return;
    if (messages.some((message) => fromCustomer(message) && message.id < 0 && !reading.ids.has(message.id)))
      setReading(undefined);
  }, [reading, messages]);

  useEffect(() => {
    if (!shown) return;
    const ids = new Set(messages.map((message) => message.id));
    const before = known.current;
    known.current = ids;
    if (!before) return;
    const reply = [...messages].reverse().find((message) => !before.has(message.id) && !fromCustomer(message));
    if (reply) setAnnouncement(`${t('New message from support')}: ${reply.message ?? reply.fileName ?? ''}`);
  }, [shown, messages.length]);

  useEffect(() => {
    if (!shown) return;
    if (!loaded.current) {
      loaded.current = new Set(messages.map((message) => message.id));
      return;
    }
    if (!closed) return;
    const before = loaded.current;
    const taken = messages.some(
      (message) =>
        fromCustomer(message) &&
        !before.has(message.id) &&
        message.status !== SupportMessageStatus.SENT &&
        message.status !== SupportMessageStatus.FAILED,
    );
    if (taken) setReopened(true);
  }, [shown, messages.map((message) => `${message.id}:${message.status ?? ''}`).join(',')]);

  // A new message scrolls to the end, unless the customer reads further up.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box && stick.current) box.scrollTop = box.scrollHeight;
  }, [shown, messages.length]);

  function onScroll(): void {
    const box = scroller.current as HTMLDivElement;
    stick.current = box.scrollHeight - box.scrollTop - box.clientHeight < STICK_DISTANCE_PX;
  }

  async function pickFile(chosenFile: File | undefined): Promise<void> {
    if (!chosenFile) return;
    const turn = ++pick.current;
    const { accepted } = await supportAttachments([chosenFile]);
    if (turn !== pick.current) return;
    setFileError(accepted.length === 0);
    if (accepted.length > 0) setFile(accepted[0]);
  }

  // The SDK shows the message at once (with a file, once it has read the file) and marks it Not sent when the DFX API
  // refuses it; Try again sends it again. Its submitMessage resolves at once and never rejects, so nothing waits for it.
  // Send shows only with the chat and is disabled without text or file.
  async function send(): Promise<void> {
    stick.current = true;
    pick.current += 1;
    setSendError(false);
    setFileError(false);
    if (file) {
      setReading({ ids: new Set(messages.map((message) => message.id)) });
      // A file that can no longer be read (moved since it was chosen) gives no message: the hold ends, and text and file
      // stay for another try.
      try {
        await toBase64(file);
      } catch {
        setReading(undefined);
        setSendError(true);
        return;
      }
      // A chat left during the read sends nothing.
      if (!mounted.current) return;
    }
    void submitMessage(text.trim() ? text : undefined, file ? [file] : []);
    setText('');
    setFile(undefined);
  }

  function body(): JSX.Element {
    if (load === 'failed') {
      return (
        <>
          <div role="alert" className={SUPPORT_DANGER}>
            {t('The ticket could not be loaded.')}
          </div>
          <button type="button" className={`${SUPPORT_BUTTON_SECOND} mt-4`} onClick={() => open(loadSupportIssue(uid))}>
            {t('Try again')}
          </button>
        </>
      );
    }
    if (!shown) return <SupportPlaceholderRows label={t('Loading the ticket')} rows={3} />;
    let previous: 'customer' | 'support' | undefined;
    let previousDay: string | undefined;
    return (
      <div className="flex flex-col gap-1 pt-2" data-testid="wallet-support-messages">
        {messages.map((message) => {
          const day = dayKey(message.created);
          const newDay = day !== previousDay;
          previousDay = day;
          if (newDay) previous = undefined;
          const mine = fromCustomer(message);
          const who = !mine && previous !== 'support';
          const turn = mine && previous === 'support';
          previous = mine ? 'customer' : 'support';
          const failed = message.status === SupportMessageStatus.FAILED;
          return (
            <div key={message.id} className="flex flex-col">
              {newDay && (
                <p className="passkey-support-day mb-2 mt-3 text-center text-[13px] font-semibold text-dfxGray-800">
                  {new Date(message.created).toLocaleDateString(locale, {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                  })}
                </p>
              )}
              {who && (
                <p className="mb-[2px] ml-1 mt-[10px] text-[13px] font-semibold text-dfxBlue-400">{t('Support')}</p>
              )}
              <div
                className={`max-w-[min(78%,440px)] whitespace-pre-wrap rounded-[16px] px-[14px] py-[10px] text-[15px] leading-[1.47] [overflow-wrap:anywhere] ${
                  mine
                    ? 'self-end rounded-br-[6px] bg-[#1e6ef7] text-white'
                    : 'self-start rounded-bl-[6px] bg-dfxGray-300 text-dfxBlue-800'
                }${turn ? ' mt-3' : ''}`}
              >
                {message.fileName && <SupportAttachment message={message} onLoad={loadFileData} />}
                {message.message}
                <time
                  className={`mt-[2px] block text-xs leading-[1.33] ${mine ? 'text-right' : 'text-left text-dfxBlue-400'}`}
                >
                  {formatSwissTime(message.created)}
                </time>
              </div>
              {failed && (
                <p
                  role="alert"
                  className="mt-1 flex items-center justify-end gap-2 self-end text-sm font-semibold text-dfxRedBlue-400"
                >
                  {t('Not sent')}
                  <button
                    type="button"
                    className="min-h-11 rounded-[12px] px-2 text-sm font-semibold text-dfxBlue-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
                    onClick={() => retry(message.id)}
                  >
                    {t('Try again')}
                  </button>
                </p>
              )}
            </div>
          );
        })}
        {sentTo && !closed && (
          <p
            role="status"
            className="mx-auto mb-1 mt-3 max-w-[420px] text-center text-sm leading-[1.43] text-dfxBlue-400"
          >
            {t('Your message has arrived. We will answer you here and then send you an e-mail to {{mail}}.', {
              mail: sentTo,
            })}
          </p>
        )}
        {closed && (
          <p className="mx-auto mb-1 mt-3 max-w-[420px] text-center text-sm leading-[1.43] text-dfxBlue-400">
            {t('This ticket is closed. Just keep writing and it will open again.')}
          </p>
        )}
      </div>
    );
  }

  const composer = shown && (
    <>
      {file && (
        <div className="mx-1 mb-2 flex min-h-[60px] items-center gap-3 rounded-[16px] bg-dfxGray-300 py-2 pl-4 pr-2">
          <SupportSvg path={SUPPORT_ICONS.file} />
          <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{file.name}</span>
          <button
            type="button"
            className={SUPPORT_ICON_BUTTON}
            aria-label={t('Remove attachment')}
            disabled={readingFile}
            onClick={() => setFile(undefined)}
          >
            <SupportSvg path={SUPPORT_ICONS.x} />
          </button>
        </div>
      )}
      {fileError && (
        <p role="alert" className={`${SUPPORT_ERROR} mx-1 mb-2 mt-0`}>
          {t('This file does not work. Please choose a PDF, JPG or PNG.')}
        </p>
      )}
      {sendError && (
        <p role="alert" className={`${SUPPORT_ERROR} mx-1 mb-2 mt-0`}>
          {t('That did not work. Your message is still here, please try again.')}
        </p>
      )}
      <input
        ref={fileInput}
        type="file"
        className="hidden"
        accept={SUPPORT_FILE_ACCEPT}
        data-testid="wallet-support-chat-file"
        onChange={(event) => {
          void pickFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <div className="passkey-support-line flex items-end gap-1">
        <button
          type="button"
          className={`${SUPPORT_ICON_BUTTON} h-12`}
          aria-label={t('Attach file')}
          disabled={readingFile}
          onClick={() => fileInput.current?.click()}
        >
          <SupportSvg path={SUPPORT_ICONS.clip} size={22} />
        </button>
        <textarea
          rows={1}
          maxLength={SUPPORT_MESSAGE_MAX_LENGTH}
          aria-label={t('Message')}
          placeholder={t('Write a message')}
          className="mx-1 block max-h-[132px] min-h-12 min-w-0 flex-1 resize-none rounded-[12px] border border-dfxGray-500 bg-white px-[14px] py-[11px] text-base leading-[1.5] text-dfxBlue-800 [field-sizing:content] placeholder:text-dfxGray-800 placeholder:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-dfxBlue-800"
          value={text}
          disabled={readingFile}
          onChange={(event) => setText(event.target.value)}
        />
        <button
          type="button"
          aria-label={t('Send')}
          disabled={(!text.trim() && !file) || readingFile}
          onClick={() => void send()}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-[12px] border-0 bg-[#1e6ef7] text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800 disabled:cursor-not-allowed disabled:bg-dfxGray-400 disabled:text-dfxGray-800"
        >
          <SupportSvg path={SUPPORT_ICONS.up} size={22} stroke={2} />
        </button>
      </div>
    </>
  );

  return (
    <SupportFrame foot={composer || undefined} footClassName={SUPPORT_COMPOSER} body={{ ref: scroller, onScroll }}>
      {body()}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </SupportFrame>
  );
}

// The attachment of a message: the DFX API sends it only when asked (loadFileData), then a click saves it under its
// name from the page's memory (a blob: URL with `download`), never from another address.
function SupportAttachment({
  message,
  onLoad,
}: {
  message: SupportMessage;
  onLoad: (messageId: number) => Promise<void>;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const look =
    'mb-[6px] flex min-h-11 w-full min-w-0 items-center gap-2 rounded-[12px] text-left font-semibold no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-current';
  const name = <span className="min-w-0 flex-1 truncate">{message.fileName}</span>;
  // At rest the attachment shows its symbol and name only, as in the design; a screen reader still hears the action.
  const status = 'shrink-0 text-xs font-normal opacity-80';
  if (message.file) {
    return (
      <a className={look} href={message.file.url} download={message.fileName}>
        <SupportSvg path={SUPPORT_ICONS.file} size={18} />
        {name}
        <span className="sr-only">{t('Download file')}</span>
      </a>
    );
  }
  return (
    <button
      type="button"
      className={`${look} border-0 p-0`}
      disabled={state === 'loading'}
      onClick={() => {
        setState('loading');
        onLoad(message.id).then(
          () => setState('idle'),
          () => setState('failed'),
        );
      }}
    >
      <SupportSvg path={SUPPORT_ICONS.file} size={18} />
      {name}
      {state === 'idle' ? (
        <span className="sr-only">{t('Load')}</span>
      ) : (
        <span className={status}>{t(state === 'loading' ? 'Loading…' : 'Download failed')}</span>
      )}
    </button>
  );
}
