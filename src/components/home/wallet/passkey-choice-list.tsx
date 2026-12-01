import { useSettingsContext } from '../../../contexts/settings.context';

export interface PasskeyChoice {
  label: string;
  hint: string;
  icon: string;
  onSelect: () => void;
  // Bank transfer stays on this page, so that row has no trailing chevron. Address rows keep it.
  hideTrailing?: boolean;
}

interface PasskeyChoiceListProps {
  choices: PasskeyChoice[];
  busy: boolean;
}

// The Receive and Send pages of the desk: the list that names the ways. A row with a chevron opens
// the next page. A row without one stays here; its failure shows on this page.
export default function PasskeyChoiceList({ choices, busy }: PasskeyChoiceListProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const row =
    'flex min-h-[60px] w-full items-center gap-3 border-b border-dfxGray-400 px-4 py-3 text-left last:border-b-0 focus-visible:outline focus-visible:outline-2';
  return (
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
          {choice.hideTrailing ? null : (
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
          )}
        </button>
      ))}
    </div>
  );
}
