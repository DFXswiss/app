import { useEffect, useRef } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { RECEIVE_ICON, SEND_ICON } from './passkey-wallet-icons';

// Each action opens its page (/wallet/receive, /wallet/send). Address routes stay reachable on their own.
export type WalletAction = 'Receive' | 'Send';

interface PasskeyWalletActionsProps {
  busy?: boolean;
  // The action whose page the user just came back from; it takes the focus again.
  focused?: WalletAction;
  onAction: (action: WalletAction) => void;
}

const actions: WalletAction[] = ['Receive', 'Send'];
const icons: Record<WalletAction, string> = {
  Receive: RECEIVE_ICON,
  Send: SEND_ICON,
};

export default function PasskeyWalletActions({ busy, focused, onAction }: PasskeyWalletActionsProps): JSX.Element {
  const { translate } = useSettingsContext();
  const buttons = useRef<Partial<Record<WalletAction, HTMLButtonElement | null>>>({});

  useEffect(() => {
    // Both buttons are mounted when this runs.
    if (focused) (buttons.current[focused] as HTMLButtonElement).focus();
  }, []);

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
