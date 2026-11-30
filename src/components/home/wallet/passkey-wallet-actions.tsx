import { useEffect, useRef } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';

// Each action opens its choice page (/wallet/receive, /wallet/send); the flows behind the choice stay as they are.
export type WalletAction = 'Receive' | 'Send';

interface PasskeyWalletActionsProps {
  busy?: boolean;
  // The action whose page the user just came back from; it takes the focus again.
  focused?: WalletAction;
  onAction: (action: WalletAction) => void;
}

const actions: WalletAction[] = ['Receive', 'Send'];
const icons: Record<WalletAction, string> = {
  Receive: 'M17 7L7 17M15 17H7V9',
  Send: 'M7 17L17 7M9 7h8v8',
};

export default function PasskeyWalletActions({ busy, focused, onAction }: PasskeyWalletActionsProps): JSX.Element {
  const { translate } = useSettingsContext();
  const buttons = useRef<Partial<Record<WalletAction, HTMLButtonElement | null>>>({});

  useEffect(() => {
    // Both buttons are mounted when this runs.
    if (focused) (buttons.current[focused] as HTMLButtonElement).focus();
  }, []);

  return (
    <nav aria-label={translate('screens/home', 'Actions')} className="mt-5 grid grid-cols-2 justify-items-center gap-y-4">
      {actions.map((action) => (
        <button
          key={action}
          ref={(element) => {
            buttons.current[action] = element;
          }}
          disabled={busy}
          className="flex min-h-[80px] w-fit flex-col items-center gap-2 rounded font-semibold focus-visible:outline focus-visible:outline-2"
          onClick={() => onAction(action)}
        >
          <span
            className="relative grid h-14 w-14 place-items-center rounded-[16px] bg-dfxGray-300 text-2xl"
            aria-hidden="true"
          >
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
          <span className="text-sm">{translate('screens/home', action)}</span>
        </button>
      ))}
    </nav>
  );
}
