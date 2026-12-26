import { useSupportChatContext } from '@dfx.swiss/react';
import { useEffect, useState, type JSX } from 'react';
import { IssueTypeLabels } from '../../config/labels';
import { useSettingsContext } from '../../contexts/settings.context';
import { isClosedTicket, newestTicketsFirst } from '../../hooks/support-ticket.hook';
import { formatSwissDate } from '../../util/utils';
import { passkeySupportUrl } from '../home/wallet/passkey-help-links';
import type { WalletSupportActions } from '../home/wallet/passkey-desk';
import { chooseTicket } from './support-memory';
import type { SupportReads } from './support-reads';
import {
  SUPPORT_BUTTON_SECOND,
  SUPPORT_CARD,
  SUPPORT_DANGER,
  SUPPORT_ICONS,
  SUPPORT_ROW,
  SUPPORT_ROW_SUB,
  SUPPORT_ROW_TEXT,
  SUPPORT_SECTION,
  SupportBadge,
  SupportChevron,
  SupportFrame,
  SupportIcon,
  SupportPlaceholderRows,
} from './support-parts';

type ListState = 'loading' | 'failed' | 'loaded';

// /wallet/support: a new ticket, the DFX FAQ on docs.dfx.swiss, and the tickets of the wallet's DFX account, newest
// first. The list is loaded on every visit, so it never shows the tickets of an account the page knew before; the first
// read is the one the slot started (SupportReads).
export default function SupportOverview({
  actions,
  reads,
}: {
  actions: WalletSupportActions;
  reads: SupportReads;
}): JSX.Element {
  const { translate, language } = useSettingsContext();
  // The wallet's texts, and the support's own (the kinds of request, their dates) as the app's support screens name them.
  const t = (key: string) => translate('screens/home', key);
  const ts = (key: string) => translate('screens/support', key);
  const { tickets, loadTickets } = useSupportChatContext();
  const [list, setList] = useState<ListState>('loading');

  // Try again shows only after an answer, so no two loads of one page overlap; an answer after the page was left
  // changes nothing (React drops the state of an unmounted page).
  function load(request: Promise<void>): void {
    setList('loading');
    request.then(
      () => setList('loaded'),
      () => setList('failed'),
    );
  }

  useEffect(() => {
    load(reads.take('tickets', loadTickets));
  }, []);

  function ticketList(): JSX.Element {
    if (list === 'loading') return <SupportPlaceholderRows label={t('Loading tickets')} />;
    if (list === 'failed') {
      return (
        <>
          <div role="alert" className={SUPPORT_DANGER}>
            {t('Your tickets could not be loaded.')}
          </div>
          <button type="button" className={`${SUPPORT_BUTTON_SECOND} mt-4`} onClick={() => load(loadTickets())}>
            {t('Try again')}
          </button>
        </>
      );
    }
    if (tickets.length === 0) {
      return (
        <p className="rounded-[16px] bg-dfxGray-300 px-4 py-5 text-[15px] leading-[1.5] text-dfxBlue-400">
          {t('No tickets yet. As soon as you write to us, you will find the conversation and our answers here.')}
        </p>
      );
    }
    return (
      // The test id names the list's content for the timing spec (e2e-stack/specs/wallet-support-timing.spec.ts).
      <div className={SUPPORT_CARD} data-testid="wallet-support-tickets">
        {newestTicketsFirst(tickets).map((ticket) => {
          const closed = isClosedTicket(ticket.state);
          return (
            <button
              key={ticket.uid}
              type="button"
              className={SUPPORT_ROW}
              onClick={() => {
                chooseTicket(actions.account, ticket.uid);
                actions.open('support-ticket');
              }}
            >
              <span className={SUPPORT_ROW_TEXT}>
                <span className="block truncate">{ts(IssueTypeLabels[ticket.type])}</span>
                {/* The date is never cut: on a narrow screen it moves to a line of its own, in one piece. */}
                <small className={SUPPORT_ROW_SUB}>
                  {ts('Created on')} <span className="whitespace-nowrap">{formatSwissDate(ticket.created)}</span>
                </small>
              </span>
              <SupportBadge closed={closed} label={t(closed ? 'Completed' : 'Open')} />
              <SupportChevron />
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <SupportFrame>
      <div className={SUPPORT_CARD}>
        <button type="button" className={SUPPORT_ROW} onClick={() => actions.open('support-new')}>
          <SupportIcon path={SUPPORT_ICONS.write} />
          <span className={SUPPORT_ROW_TEXT}>
            {t('Create ticket')}
            <small className={SUPPORT_ROW_SUB}>{t('Write to us, we answer you here')}</small>
          </span>
          <SupportChevron />
        </button>
        {/* Another site, not the main app: the DFX FAQ on docs.dfx.swiss in the app language (passkeySupportUrl). */}
        <a className={SUPPORT_ROW} href={passkeySupportUrl(language?.symbol)} target="_blank" rel="noopener noreferrer">
          <SupportIcon path={SUPPORT_ICONS.support} />
          <span className={SUPPORT_ROW_TEXT}>
            {t('Frequently asked questions')}
            <small className={SUPPORT_ROW_SUB}>{t('FAQ on docs.dfx.swiss, opens in a new tab')}</small>
          </span>
          <SupportChevron external />
        </a>
      </div>
      <h2 className={SUPPORT_SECTION}>{t('Your tickets')}</h2>
      {ticketList()}
    </SupportFrame>
  );
}
