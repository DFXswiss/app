import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeySheet from './passkey-sheet';

export interface PasskeyChoice {
  label: string;
  hint: string;
  icon: string;
  onSelect: () => void;
}

interface PasskeyChoiceSheetProps {
  title: string;
  choices: PasskeyChoice[];
  busy: boolean;
  note?: string;
  onClose: () => void;
}

// The Receive and Send actions of the desk: one sheet that names the ways and opens the chosen one.
export default function PasskeyChoiceSheet({
  title,
  choices,
  busy,
  note,
  onClose,
}: PasskeyChoiceSheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const row =
    'flex min-h-[60px] w-full items-center gap-3 border-b border-dfxGray-400 px-4 py-3 text-left last:border-b-0 focus-visible:outline focus-visible:outline-2';
  return (
    <PasskeySheet title={t(title)} onClose={onClose} busy={busy}>
      {note && (
        <p role="alert" className="my-3 break-all text-dfxRed-150">
          {t(note)}
        </p>
      )}
      <div className="mt-2 overflow-hidden rounded-[16px] bg-dfxGray-300">
        {choices.map((choice) => (
          <button key={choice.label} className={row} disabled={busy} onClick={choice.onSelect}>
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-white text-dfxBlue-800">
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={choice.icon} />
              </svg>
            </span>
            <span className="min-w-0 flex-1 text-base font-medium">
              {t(choice.label)}
              <small className="block text-sm font-normal leading-5 text-dfxGray-800">{t(choice.hint)}</small>
            </span>
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-[18px] w-[18px] shrink-0 text-dfxGray-800"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        ))}
      </div>
    </PasskeySheet>
  );
}
