import { SupportIssueReason, SupportIssueType, useSupportChatContext, useUserContext } from '@dfx.swiss/react';
import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import { IssueTypeLabels } from '../../config/labels';
import { useSettingsContext } from '../../contexts/settings.context';
import {
  SUPPORT_FILE_ACCEPT,
  HeldTicketNotSent,
  SUPPORT_MESSAGE_MAX_LENGTH,
  supportAttachments,
  ticketJoinedBy,
  useSupportTicket,
} from '../../hooks/support-ticket.hook';
import type { WalletSupportActions } from '../home/wallet/passkey-desk';
import { useSendPageStep } from '../home/wallet/passkey-wallet-page';
import { chooseTicket } from './support-memory';
import SupportMail from './support-mail';
import {
  SUPPORT_BUTTON,
  SUPPORT_BUTTON_BUSY,
  SUPPORT_CARD,
  SUPPORT_DANGER,
  SUPPORT_ERROR,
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

// /wallet/support/new: the first e-mail address of the account when it has none (on this page, SupportMail), then the
// form. The ticket's name is the kind of request, as the RealUnit app sends it: the form asks for no name.
export default function SupportNew({ actions }: { actions: WalletSupportActions }): JSX.Element {
  const { translate } = useSettingsContext();
  const { user } = useUserContext();
  // Whether the account had an address when the page opened, or got one on this page.
  const [mailDone, setMailDone] = useState(false);
  if (!user) {
    return (
      <SupportFrame>
        <SupportPlaceholderRows label={translate('screens/home', 'Loading your account')} rows={3} />
      </SupportFrame>
    );
  }
  if (!user.mail && !mailDone) return <SupportMail onDone={() => setMailDone(true)} actions={actions} />;
  return <SupportForm actions={actions} />;
}

function SupportForm({ actions }: { actions: WalletSupportActions }): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const ts = (key: string) => translate('screens/support', key);
  const { tickets, loadTickets } = useSupportChatContext();
  const { createTicket } = useSupportTicket();
  const pageStep = useSendPageStep();
  const [type, setType] = useState(SupportIssueType.GENERIC_ISSUE);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File>();
  const [fileError, setFileError] = useState(false);
  const [sendError, setSendError] = useState(false);
  const [sending, setSending] = useState(false);
  // The tickets of this account, loaded on this page: the note that a message joins a ticket needs them.
  const [ticketsLoaded, setTicketsLoaded] = useState(false);
  const mounted = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);
  const radios = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    mounted.current = true;
    // The bar shows the route's title, and Back leaves the page (to the list).
    pageStep?.name(undefined);
    pageStep?.setBack(undefined);
    loadTickets().then(
      () => {
        if (mounted.current) setTicketsLoaded(true);
      },
      // Without the list the note does not show; sending works the same.
      () => undefined,
    );
    return () => {
      mounted.current = false;
    };
  }, []);

  const joins = ticketsLoaded && ticketJoinedBy(tickets, type, SupportIssueReason.OTHER) !== undefined;
  const canSend = text.trim().length > 0 && !sending;

  async function pickFile(chosen: File | undefined): Promise<void> {
    if (!chosen) return;
    const { accepted } = await supportAttachments([chosen]);
    if (!mounted.current) return;
    setFileError(accepted.length === 0);
    if (accepted.length > 0) setFile(accepted[0]);
  }

  // Send is the only way to send, and it is disabled while a ticket is sent or the message is empty: one ticket per
  // click.
  async function send(): Promise<void> {
    setSending(true);
    setSendError(false);
    try {
      const uid = await createTicket(
        { type, reason: SupportIssueReason.OTHER, name: IssueTypeLabels[type], message: text },
        file,
        // The list this page loaded for the signed-in account; none while it is not loaded.
        ticketsLoaded ? tickets : undefined,
      );
      if (!mounted.current) return;
      chooseTicket(actions.account, uid, true);
      // The chat takes this page's place: Back from it returns to the list, not to the form.
      actions.replace('support-ticket', true);
    } catch (caught) {
      if (!mounted.current) return;
      // The message joined the ticket the chat holds and waits there as not sent: its chat shows it with Try again,
      // so it is never sent twice.
      if (caught instanceof HeldTicketNotSent) {
        chooseTicket(actions.account, caught.uid);
        actions.replace('support-ticket', true);
        return;
      }
      // Text and file stay, so the customer sends them again.
      setSendError(true);
    } finally {
      if (mounted.current) setSending(false);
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
        <div role="status" className={`${SUPPORT_NOTICE} mt-4`}>
          {t('You already have a ticket about this. Your message will be added to it.')}
        </div>
      )}
    </SupportFrame>
  );
}
