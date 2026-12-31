import { SupportIssue, SupportIssueReason, SupportIssueType, useSupportChatContext, useUser } from '@dfx.swiss/react';
import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import { IssueTypeLabels } from '../../config/labels';
import { useSettingsContext } from '../../contexts/settings.context';
import {
  SUPPORT_FILE_ACCEPT,
  SUPPORT_MESSAGE_MAX_LENGTH,
  supportAttachments,
  ticketJoinedBy,
  useSupportTicket,
} from '../../hooks/support-ticket.hook';
import type { WalletSupportActions } from '../home/wallet/passkey-desk';
import { useSendPageStep } from '../home/wallet/passkey-wallet-page';
import { chooseTicket } from './support-memory';
import SupportMail, { ticketAccess, type TicketAccess } from './support-mail';
import type { SupportReads } from './support-reads';
import {
  SUPPORT_BUTTON,
  SUPPORT_BUTTON_BUSY,
  SUPPORT_BUTTON_SECOND,
  SUPPORT_CARD,
  SUPPORT_DANGER,
  SUPPORT_ERROR,
  SUPPORT_FIELD,
  SUPPORT_HELP,
  SUPPORT_ICON_BUTTON,
  SUPPORT_ICONS,
  SUPPORT_INPUT,
  SUPPORT_LABEL,
  SUPPORT_NOTICE,
  SUPPORT_ROW,
  SUPPORT_ROW_SUB,
  SUPPORT_ROW_TEXT,
  SupportFrame,
  SupportIcon,
  SupportPlaceholderRows,
  SupportSvg,
} from './support-parts';

// The kinds of request the wallet offers, each with the reason Other: the DFX API adds a message to an existing ticket
// of the same kind and reason without a transaction (ticketJoinedBy).
export const WALLET_TICKET_TYPES: { type: SupportIssueType; icon: string; hint: string }[] = [
  { type: SupportIssueType.GENERIC_ISSUE, icon: SUPPORT_ICONS.support, hint: 'Wallet, buying and selling' },
  { type: SupportIssueType.BUG_REPORT, icon: SUPPORT_ICONS.bug, hint: 'Something does not work' },
  { type: SupportIssueType.KYC_ISSUE, icon: SUPPORT_ICONS.id, hint: 'Identity and verification' },
];

// /wallet/support/new: the first e-mail address of the account when the DFX API asks for it (on this page, SupportMail),
// then the form. The ticket's name is the kind of request, as the RealUnit app sends it: the form asks for no name.
export default function SupportNew({
  actions,
  reads,
}: {
  actions: WalletSupportActions;
  reads: SupportReads;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  // The page reads the account itself on arrival: the user context of the SDK keeps no error when its own read fails
  // (reloadUser catches nothing), so the page could not tell a failed read from one that is still running.
  const { getUser } = useUser();
  const [account, setAccount] = useState<TicketAccess | 'loading' | 'failed'>('loading');
  // The tickets of the account, which the note of the form needs (a message that joins a ticket). They are read on
  // arrival beside the account, not after it: the requests a page waits for run side by side
  // (docs/response-time-rule.md). Both first reads are the ones the slot started (SupportReads).
  const { tickets, loadTickets } = useSupportChatContext();
  const [ticketsRead, setTicketsRead] = useState<'loading' | 'failed' | 'loaded'>('loading');

  // Try again shows only after an answer, so no two reads overlap; an answer after the page was left changes nothing.
  function read(request: Promise<object | undefined> = getUser()): void {
    setAccount('loading');
    request.then(
      (user) => setAccount(ticketAccess(user)),
      () => setAccount('failed'),
    );
  }

  // Without the tickets the note does not show; sending works the same. A failed read is tried again with the account's
  // Try again (never while it still runs).
  function readTickets(request: Promise<void> = loadTickets()): void {
    setTicketsRead('loading');
    request.then(
      () => setTicketsRead('loaded'),
      () => setTicketsRead('failed'),
    );
  }

  function retry(): void {
    read();
    if (ticketsRead === 'failed') readTickets();
  }

  useEffect(() => {
    read(reads.take('account', getUser));
    readTickets(reads.take('tickets', loadTickets));
  }, []);

  if (account === 'loading') {
    return (
      <SupportFrame>
        <SupportPlaceholderRows label={t('Loading your account')} rows={3} />
      </SupportFrame>
    );
  }
  // An answer without a capability the page knows fails closed, as a failed read does.
  if (account === 'failed' || account.kind === 'unknown') {
    return (
      <SupportFrame>
        <div role="alert" className={SUPPORT_DANGER}>
          {t('Your account could not be loaded.')}
        </div>
        <button type="button" className={`${SUPPORT_BUTTON_SECOND} mt-4`} onClick={retry}>
          {t('Try again')}
        </button>
      </SupportFrame>
    );
  }
  // The DFX API decides (ticketAccess): the form only when it takes a ticket from the account, with the account's
  // address, which the chat names when the ticket was sent. The mail step names the address the DFX API answered after
  // the merge mail, once it takes a ticket; without one (a save, or the account had another address already) the page
  // reads the account again and decides anew.
  if (account.kind === 'locked') {
    return (
      <SupportFrame>
        <div role="alert" className={SUPPORT_DANGER}>
          {t('This account cannot get an e-mail address, so no ticket can be sent from here.')}
        </div>
      </SupportFrame>
    );
  }
  if (account.kind === 'mail') {
    return <SupportMail onDone={(mail) => (mail ? setAccount({ kind: 'form', mail }) : read())} actions={actions} />;
  }
  return <SupportForm actions={actions} mail={account.mail} tickets={ticketsRead === 'loaded' ? tickets : undefined} />;
}

// `mail`: the account's address, where the DFX API writes when the support answers. `tickets`: the account's tickets
// once they are read (SupportNew reads them on arrival), undefined until then or when the read failed.
function SupportForm({
  actions,
  mail,
  tickets,
}: {
  actions: WalletSupportActions;
  mail: string;
  tickets?: SupportIssue[];
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const ts = (key: string) => translate('screens/support', key);
  const { createTicket } = useSupportTicket();
  const pageStep = useSendPageStep();
  const [type, setType] = useState(SupportIssueType.GENERIC_ISSUE);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File>();
  const [fileError, setFileError] = useState(false);
  const [sendError, setSendError] = useState(false);
  const [sending, setSending] = useState(false);
  // Whether the page is still shown: a ticket that is created after the page was left opens no chat.
  const mounted = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);
  // The newest pick of a file: a check that a later pick or a Send overtook drops its result.
  const pick = useRef(0);
  const radios = useRef<(HTMLButtonElement | null)[]>([]);

  // The bar shows the route's title, and Back leaves the page (to the list): the e-mail step before the form gives both
  // back when it goes (SupportMail).
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pageStep?.setBusy?.(false);
    };
  }, []);

  // While the ticket is sent, the page holds its way back, so the chat of the new ticket or the refusal is never left
  // behind (and the same message is not sent a second time from a list that does not show it yet).
  useEffect(() => {
    pageStep?.setBusy?.(sending);
  }, [sending]);

  const joins = tickets !== undefined && ticketJoinedBy(tickets, type, SupportIssueReason.OTHER) !== undefined;
  const canSend = text.trim().length > 0 && !sending;

  async function pickFile(chosen: File | undefined): Promise<void> {
    if (!chosen) return;
    const turn = ++pick.current;
    const { accepted } = await supportAttachments([chosen]);
    if (turn !== pick.current) return;
    setFileError(accepted.length === 0);
    if (accepted.length > 0) setFile(accepted[0]);
  }

  // Send is the only way to send, and it is disabled while a ticket is sent or the message is empty: one ticket per
  // click.
  async function send(): Promise<void> {
    pick.current += 1;
    setSending(true);
    setSendError(false);
    try {
      const uid = await createTicket(
        { type, reason: SupportIssueReason.OTHER, name: IssueTypeLabels[type], message: text },
        file,
      );
      if (!mounted.current) return;
      chooseTicket(actions.account, uid, mail);
      // The chat takes this page's place: Back from it returns to the list, not to the form.
      actions.replace('support-ticket', true);
    } catch {
      // Text and file stay, so the customer sends them again.
      setSendError(true);
    } finally {
      setSending(false);
    }
  }

  // The kinds of request are one radio group: the arrow keys move the choice, as in every radio group.
  function onRadioKey(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = (index + step + WALLET_TICKET_TYPES.length) % WALLET_TICKET_TYPES.length;
    setType(WALLET_TICKET_TYPES[next].type);
    radios.current[next]?.focus();
  }

  return (
    <SupportFrame
      foot={
        <>
          {sendError && (
            <div role="alert" className={`${SUPPORT_DANGER} mb-3`}>
              {t('That did not work. Your message is still here, please try again.')}
            </div>
          )}
          <button
            type="button"
            className={`${SUPPORT_BUTTON}${sending ? ` ${SUPPORT_BUTTON_BUSY}` : ''}`}
            disabled={!canSend}
            aria-busy={sending}
            onClick={() => void send()}
          >
            {sending && (
              <span
                aria-hidden="true"
                className="h-[18px] w-[18px] animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none"
              />
            )}
            {sending ? t('Sending…') : t('Send')}
          </button>
        </>
      }
    >
      <span id="wallet-support-type" className={SUPPORT_LABEL}>
        {ts('Issue type')}
      </span>
      <div role="radiogroup" aria-labelledby="wallet-support-type" className={SUPPORT_CARD}>
        {WALLET_TICKET_TYPES.map((option, index) => {
          const checked = option.type === type;
          return (
            <button
              key={option.type}
              ref={(element) => {
                radios.current[index] = element;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              className={SUPPORT_ROW}
              disabled={sending}
              onClick={() => setType(option.type)}
              onKeyDown={(event) => onRadioKey(event, index)}
            >
              <SupportIcon path={option.icon} />
              <span className={SUPPORT_ROW_TEXT}>
                {ts(IssueTypeLabels[option.type])}
                <small className={SUPPORT_ROW_SUB}>{t(option.hint)}</small>
              </span>
              <span
                aria-hidden="true"
                className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 ${
                  checked ? 'border-[#1e6ef7] bg-[#1e6ef7] text-white' : 'border-dfxGray-600 bg-white text-transparent'
                }`}
              >
                <SupportSvg path={SUPPORT_ICONS.check} size={14} stroke={3} />
              </span>
            </button>
          );
        })}
      </div>
      <div className={SUPPORT_FIELD}>
        <label htmlFor="wallet-support-message" className={SUPPORT_LABEL}>
          {t('Your message')}
        </label>
        <textarea
          id="wallet-support-message"
          className={`${SUPPORT_INPUT} min-h-[132px] resize-none [@media(max-height:700px)]:min-h-24`}
          maxLength={SUPPORT_MESSAGE_MAX_LENGTH}
          placeholder={t('Describe your request')}
          aria-describedby="wallet-support-message-hint"
          value={text}
          disabled={sending}
          onChange={(event) => setText(event.target.value)}
        />
        <p id="wallet-support-message-hint" className={SUPPORT_HELP}>
          {t('Never write your 12 words in a message. DFX never asks for them.')}
        </p>
      </div>
      <input
        ref={fileInput}
        type="file"
        className="hidden"
        accept={SUPPORT_FILE_ACCEPT}
        data-testid="wallet-support-file"
        onChange={(event) => {
          void pickFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      {file ? (
        <div className="mt-3 flex min-h-[60px] items-center gap-3 rounded-[16px] bg-dfxGray-300 py-2 pl-4 pr-2">
          <SupportSvg path={SUPPORT_ICONS.file} />
          <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{file.name}</span>
          <button
            type="button"
            className={SUPPORT_ICON_BUTTON}
            aria-label={t('Remove attachment')}
            disabled={sending}
            onClick={() => setFile(undefined)}
          >
            <SupportSvg path={SUPPORT_ICONS.x} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="mt-3 flex min-h-[52px] w-full items-center gap-3 rounded-[12px] border border-dfxGray-500 bg-white px-4 py-[6px] text-left text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
          disabled={sending}
          onClick={() => fileInput.current?.click()}
        >
          <SupportSvg path={SUPPORT_ICONS.clip} />
          <span className="min-w-0 flex-1 text-[15px] font-semibold">{t('Attach file')}</span>
          <small className="shrink-0 text-sm text-dfxGray-800">PDF, JPG, PNG</small>
        </button>
      )}
      {fileError && (
        <p role="alert" className={SUPPORT_ERROR}>
          {t('This file does not work. Please choose a PDF, JPG or PNG.')}
        </p>
      )}
      {joins && (
        <div role="status" className={`${SUPPORT_NOTICE} mt-4`} data-testid="wallet-support-joins">
          {t('You already have a ticket about this. Your message will be added to it.')}
        </div>
      )}
    </SupportFrame>
  );
}
