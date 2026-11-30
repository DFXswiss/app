import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeySheet from './passkey-sheet';

export interface PasskeyAddressBookEntry {
  name: string;
  address: string;
}

export interface PasskeyAddressBookSource {
  entries: PasskeyAddressBookEntry[];
  save: (address: string) => void;
}

interface PasskeyAddressBookProps {
  entries: PasskeyAddressBookEntry[];
  onClose: () => void;
  onSelect: (address: string) => void;
  returnFocus?: HTMLElement | null;
}

function shortenedAddress(address: string): string {
  return `${address.slice(0, 12)}…${address.slice(-10)}`;
}

export default function PasskeyAddressBook({
  entries,
  onClose,
  onSelect,
  returnFocus,
}: PasskeyAddressBookProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  return (
    <PasskeySheet title={t('Address book')} onClose={onClose} returnFocus={returnFocus}>
      {entries.length === 0 ? (
        <p className="py-8 text-center text-dfxGray-700">{t('No saved addresses yet.')}</p>
      ) : (
        <div className="overflow-hidden rounded-[16px] bg-dfxGray-300">
          {entries.map((entry) => (
            <button
              key={`${entry.name}:${entry.address}`}
              type="button"
              onClick={() => onSelect(entry.address)}
              className="flex min-h-[68px] w-full items-center gap-3 border-b border-white px-4 py-3 text-left last:border-b-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white" aria-hidden="true">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.75">
                  <path d="M12 12a4 4 0 100-8 4 4 0 000 8zM5 21a7 7 0 0114 0" />
                </svg>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-dfxBlue-800">{entry.name}</span>
                <span className="block truncate font-mono text-sm text-dfxGray-800">{shortenedAddress(entry.address)}</span>
              </span>
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5 shrink-0 text-dfxBlue-800"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          ))}
        </div>
      )}
    </PasskeySheet>
  );
}
