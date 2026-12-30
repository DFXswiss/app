import { useEffect, useRef, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';

export interface ActionChoice {
  icon: string;
  // English sources, translated on screen.
  label: string;
  subtitle: string;
  // The first step of an empty wallet stands out.
  primary?: boolean;
  // The user just came back from the page of this row; it takes the focus again.
  focused?: boolean;
  // None: the row cannot be chosen now.
  onChoose?: () => void;
}

// The rows of the glass wallet that open a page: the selection behind Receive and Send, and the start of an empty wallet.
export default function PasskeyActionChoice({ choices }: { choices: ActionChoice[] }): JSX.Element {
  const { translate } = useSettingsContext();
  const returned = useRef<HTMLButtonElement>(null);

  useEffect(() => returned.current?.focus(), []);

  return (
    <div className="passkey-action-choice">
      {choices.map(({ icon, label, subtitle, primary, focused, onChoose }) => (
        <button
          key={label}
          ref={focused ? returned : undefined}
          type="button"
          disabled={!onChoose}
          data-primary={primary}
          className="passkey-action-row flex min-h-[72px] w-full items-center gap-3 px-4 py-3 text-left disabled:text-dfxGray-700"
          onClick={onChoose}
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-dfxGray-300">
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
              <path d={icon} />
            </svg>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-medium">{translate('screens/home', label)}</span>
            <span className="block text-sm text-dfxGray-800">{translate('screens/home', subtitle)}</span>
          </span>
          <svg
            viewBox="0 0 24 24"
            className="h-[18px] w-[18px] shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      ))}
    </div>
  );
}
