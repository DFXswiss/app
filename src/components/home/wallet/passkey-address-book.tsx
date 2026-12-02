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
  return address.length <= 19 ? address : `${address.slice(0, 10)}…${address.slice(-8)}`;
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
      <div className="overflow-hidden rounded-[16px] bg-dfxGray-300">
        {entries.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm leading-[1.43] text-dfxGray-800">
            {t('No saved addresses yet.')}
          </p>
        ) : (
          entries.map((entry) => (
            <button
              key={`${entry.name}:${entry.address}`}
              type="button"
              onClick={() => onSelect(entry.address)}
              className="grid min-h-[60px] w-full grid-cols-[auto_1fr_auto] items-center gap-3 border-t border-dfxGray-400 bg-transparent px-4 py-3 text-left text-dfxBlue-800 first:border-t-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-white" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 4a4 4 0 110 8 4 4 0 010-8zM4.5 20c1.2-3.3 4-5 7.5-5s6.3 1.7 7.5 5" />
                </svg>
              </span>
              <span className="min-w-0">
                <span className="block text-base font-medium leading-[1.5]">{entry.name}</span>
                <span className="passkey-address-book-address block truncate text-sm font-normal leading-[1.43] text-dfxBlue-400">
                  {shortenedAddress(entry.address)}
                </span>
              </span>
              <svg
                viewBox="0 0 24 24"
                className="h-[18px] w-[18px] shrink-0 text-dfxBlue-400"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          ))
        )}
      </div>
    </PasskeySheet>
  );
}
