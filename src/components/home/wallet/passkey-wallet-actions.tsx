import { useContext, useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeyActionChoice from './passkey-action-choice';
import { GlassDesignContext } from './passkey-glass/context';
import { GLASS_RECEIVE_ICON, GLASS_SCAN_ICON, GLASS_SEND_ICON, RECEIVE_ICON, SEND_ICON } from './passkey-wallet-icons';

// Each action opens its page (/wallet/receive, /wallet/send). Address routes stay reachable on their own.
export type WalletAction = 'Receive' | 'Send';

interface PasskeyWalletActionsProps {
  busy?: boolean;
  entryKey?: string;
  onChoiceOpen?: (open: boolean) => void;
  onBuy?: () => void;
  onSell?: () => void;
  // The action whose page the user just came back from; it takes the focus again.
  focused?: WalletAction;
  onAction: (action: WalletAction, fromChoice?: boolean) => void;
}

const actions: WalletAction[] = ['Receive', 'Send'];
const icons: Record<WalletAction, string> = {
  Receive: RECEIVE_ICON,
  Send: SEND_ICON,
};
const dockIcons = { Receive: GLASS_RECEIVE_ICON, Scan: GLASS_SCAN_ICON, Send: GLASS_SEND_ICON };
const dockActions = ['Receive', 'Scan', 'Send'] as const;

export default function PasskeyWalletActions({
  busy,
  focused,
  entryKey = 'default',
  onChoiceOpen,
  onBuy,
  onSell,
  onAction,
}: PasskeyWalletActionsProps): JSX.Element {
  const { translate } = useSettingsContext();
  const scanOrigin = useContext(GlassDesignContext);
  const buttons = useRef<Partial<Record<WalletAction | 'Scan', HTMLButtonElement | null>>>({});
  const [choice, setChoice] = useState<{ action: WalletAction; trigger: HTMLButtonElement } | undefined>(undefined);
  const offered = choice && (choice.action === 'Receive' ? onBuy : onSell);

  useEffect(() => {
    if (!choice || !onChoiceOpen) return;
    onChoiceOpen(true);
    return () => onChoiceOpen(false);
  }, [choice, onChoiceOpen]);

  useEffect(() => {
    if (!focused) return;
    const scan = focused === 'Send' && scanOrigin?.current.has(entryKey);
    (buttons.current[scan ? 'Scan' : focused] as HTMLButtonElement).focus();
  }, [entryKey, focused, scanOrigin]);

  useEffect(() => {
    if (choice && (busy || !scanOrigin || !offered)) setChoice(undefined);
  }, [busy, scanOrigin, choice, offered]);

  if (scanOrigin) {
    const t = (key: string) => translate('screens/home', key);
    const bank = { Receive: onBuy, Send: onSell };
    const openBitcoin = (action: WalletAction): void => {
      scanOrigin.current.delete(entryKey);
      if (choice) onAction(action, true);
      else onAction(action);
    };
    return (
      <>
        <nav aria-label={t('Actions')} className="passkey-home-dock">
          {dockActions.map((action) => {
            const trade = action !== 'Scan' && bank[action];
            const name = trade ? (action === 'Receive' ? 'Receive or buy' : 'Send or sell') : action;
            return (
              <button
                key={action}
                type="button"
                aria-label={t(name)}
                aria-haspopup={trade ? 'dialog' : undefined}
                aria-expanded={trade ? choice?.action === action : undefined}
                data-glass={action === 'Scan' ? 'primary' : 'dock-action'}
                className={action === 'Scan' ? 'passkey-home-scan' : 'passkey-home-dock-action'}
                ref={(element) => {
                  buttons.current[action] = element;
                }}
                disabled={busy}
                onClick={(event) => {
                  if (choice) return;
                  if (action === 'Scan') {
                    scanOrigin.current.add(entryKey);
                    onAction('Send');
                  } else if (trade) setChoice({ action, trigger: event.currentTarget });
                  else openBitcoin(action);
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d={dockIcons[action]} />
                </svg>
                {action !== 'Scan' && (
                  <span>
                    {t(action)}
                    {trade && <small>{t(action === 'Receive' ? 'Buy' : 'Sell')}</small>}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        {choice && offered && !busy && (
          <PasskeyActionChoice
            key={choice.action}
            {...choice}
            onClose={() => setChoice(undefined)}
            onAction={openBitcoin}
            onBank={offered}
          />
        )}
      </>
    );
  }

  return (
    <nav aria-label={translate('screens/home', 'Actions')} className="mt-[20px] flex justify-center gap-8">
      {actions.map((action) => (
        <button
          key={action}
          ref={(element) => {
            buttons.current[action] = element;
          }}
          disabled={busy}
          className="grid min-h-[80px] min-w-[80px] place-items-center gap-2 rounded-md border-0 px-2 py-1 text-base font-normal leading-normal text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:text-dfxGray-700"
          onClick={() => onAction(action)}
        >
          <span className="grid h-14 w-14 place-items-center rounded-[16px] bg-dfxGray-300" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              className="h-6 w-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d={icons[action]} />
            </svg>
          </span>
          <span>{translate('screens/home', action)}</span>
        </button>
      ))}
    </nav>
  );
}
