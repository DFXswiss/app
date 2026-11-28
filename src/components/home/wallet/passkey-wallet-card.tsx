import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeyDfxLogo from './passkey-dfx-logo';

// The card background shared by the wallet card and the welcome step before a new wallet.
export const PASSKEY_CARD_BACKGROUND = {
  backgroundImage:
    'linear-gradient(180deg, rgba(17,57,98,.92), rgba(7,36,64,.96)), url(https://dfx.swiss/images/app/berge.jpg)',
  backgroundPosition: 'center',
  backgroundSize: 'cover',
};

export function formatWalletAmount(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

interface PasskeyWalletCardProps {
  balance?: { chf: number; eur: number };
  currency: 'CHF' | 'EUR';
  onCurrencyChange: (currency: 'CHF' | 'EUR') => void;
  expanded: boolean;
  busy?: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onSettings: () => void;
  onHome: () => void;
}

export default function PasskeyWalletCard({
  balance,
  currency,
  onCurrencyChange,
  expanded,
  busy,
  onExpandedChange,
  onSettings,
  onHome,
}: PasskeyWalletCardProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const button =
    'min-h-[44px] rounded-lg px-4 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
  const currentSymbol = currency;
  const value = balance?.[currentSymbol.toLowerCase() as 'chf' | 'eur'];
  const formatted = value === undefined ? undefined : formatWalletAmount(value, locale);
  const lastSeparator = formatted ? Math.max(formatted.lastIndexOf('.'), formatted.lastIndexOf(',')) : -1;
  return (
    <header
      className="overflow-hidden rounded-[20px] text-white shadow-[0_3px_20px_-10px_rgba(0,0,0,0.25),0_12px_32px_rgba(7,36,64,0.14)]"
      style={PASSKEY_CARD_BACKGROUND}
    >
      <div className="px-5 pt-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="flex items-center gap-3 text-[18px] font-semibold">
            <a
              href="/"
              aria-label={t('DFX home')}
              onClick={(event) => {
                if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                  event.preventDefault();
                  if (!busy) onHome();
                }
              }}
              className="flex min-h-[44px] items-center focus-visible:outline focus-visible:outline-2"
            >
              <PasskeyDfxLogo className="h-5 w-auto" idPrefix="dfxw" />
            </a>
            <span className="h-4 border-l border-white/30" />
            {t('Wallet')}
          </h1>
          <button
            className={`${button} inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 text-sm`}
            disabled={busy}
            onClick={onSettings}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" />
            </svg>{' '}
            {t('Settings')}
          </button>
        </div>
        <div className="mt-4 flex items-center justify-between gap-2">
          <span className="text-sm">{t('Total balance')}</span>
          <div role="group" className="flex rounded-lg bg-white/10 p-1" aria-label={t('Currency')}>
            {(['CHF', 'EUR'] as const).map((symbol) => (
              <button
                key={symbol}
                aria-pressed={currentSymbol === symbol}
                className={`min-h-[44px] min-w-[52px] rounded-md px-2 text-sm ${
                  currentSymbol === symbol ? 'bg-white text-dfxBlue-800' : ''
                }`}
                onClick={() => onCurrencyChange(symbol)}
              >
                {symbol}
              </button>
            ))}
          </div>
        </div>
        <button
          className="my-2 block min-h-[56px] max-w-full text-left focus-visible:outline focus-visible:outline-2"
          onClick={() => onExpandedChange(!expanded)}
        >
          <span className="sr-only">{t('Total balance')} </span>
          {formatted === undefined ? (
            <span className="block text-xl font-semibold text-white/80">{t('Not available yet')}</span>
          ) : (
            <span className="whitespace-nowrap">
              <span className="mr-2 text-xl">{currentSymbol === 'EUR' ? '€' : 'CHF'}</span>
              <span className="text-4xl font-bold sm:text-5xl">{formatted.slice(0, lastSeparator)}</span>
              <span className="text-2xl">{formatted.slice(lastSeparator)}</span>
            </span>
          )}
        </button>
      </div>
      <button
        aria-expanded={expanded}
        aria-controls="passkey-wallet-details"
        className="flex min-h-[48px] w-full items-center justify-between border-t border-white/20 bg-black/20 px-5 font-semibold focus-visible:outline focus-visible:outline-2"
        onClick={() => onExpandedChange(!expanded)}
      >
        {t(expanded ? 'Hide wallet' : 'Show wallet')}
        <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-full bg-white/10">
          <svg
            viewBox="0 0 24 24"
            className={`h-4 w-4 ${expanded ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </span>
      </button>
    </header>
  );
}
