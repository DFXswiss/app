import { useContext, useEffect, useRef, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeyDfxLogo from './passkey-dfx-logo';
import { GlassDesignContext } from './passkey-glass/context';
import { currencySymbol, formatWalletAmount, type WalletCurrency } from './passkey-price';
import { GLASS_PASSKEY_ICON } from './passkey-wallet-icons';
import { WALLET_ROOT } from './passkey-wallet-routes';

// The card background shared by the wallet card and the welcome step before a new wallet.
export const PASSKEY_CARD_BACKGROUND = {
  backgroundImage: 'linear-gradient(180deg, rgba(17,57,98,.92), rgba(7,36,64,.96)), url(/images/berge.jpg)',
  backgroundPosition: 'center',
  backgroundSize: 'cover',
};

export const TEST_VALUE_HINT = 'Test value at the Bitcoin price';

interface PasskeyWalletCardProps {
  // Total in `currency` as wallet-api returns it; undefined while it loads or after it failed.
  total?: number;
  currency: WalletCurrency;
  // wallet-api marks the total of a test network valued at the mainnet BTC price.
  testValue?: boolean;
  // Balance chart. The collapsed card leaves it out; Show wallet mounts it under the total.
  chart?: ReactNode;
  // The portfolio chart shows at once, also on the collapsed card.
  chartAlways?: boolean;
  // wallet-api names no total while a wallet syncs: the card says so instead of "Not available yet".
  syncing?: boolean;
  expanded: boolean;
  // False: the wallet has no details below the card, so the card offers no Show wallet.
  collapsible?: boolean;
  busy?: boolean;
  // The wallet is known to be empty and unused (passkey-empty-wallet.ts): the card greets instead of showing a balance.
  welcome?: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onSettings: () => void;
  // The user just came back from a page the settings opened; Settings takes the focus again.
  focusSettings?: boolean;
  onHome: () => void;
  // Switch walletPullToRefresh, installed app only: the reload button beside Settings, which starts the reload of
  // «Reload data». Without it the header has no such button.
  onReload?: () => void;
  // The reload of the button (or of a pull) runs: its arrow spins.
  reloading?: boolean;
}

const focus =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

export default function PasskeyWalletCard({
  total,
  currency,
  testValue,
  chart,
  chartAlways,
  syncing,
  expanded,
  collapsible = true,
  busy,
  welcome,
  onExpandedChange,
  onSettings,
  focusSettings,
  onHome,
  onReload,
  reloading,
}: PasskeyWalletCardProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  const settings = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // The Settings button is mounted when this runs.
    if (focusSettings) (settings.current as HTMLButtonElement).focus();
  }, []);

  const t = (key: string) => translate('screens/home', key);
  const formatted = total === undefined ? undefined : formatWalletAmount(total, locale);
  const lastSeparator = formatted ? Math.max(formatted.lastIndexOf('.'), formatted.lastIndexOf(',')) : -1;
  return (
    <header
      className={`overflow-hidden rounded-[20px] p-[20px] text-white shadow-[0_3px_20px_-10px_rgba(0,0,0,0.25),0_12px_32px_rgba(7,36,64,0.14)] [container-type:inline-size]${
        glass && collapsible && !welcome ? ' passkey-wallet-card-fold' : ''
      }`}
      style={{ background: `${PASSKEY_CARD_BACKGROUND.backgroundImage} center / cover` }}
    >
      <div className="flex items-center gap-3">
        <h1 className="flex min-w-0 items-center gap-3 text-lg font-semibold">
          <a
            href={WALLET_ROOT}
            aria-label={t('Wallet home')}
            onClick={(event) => {
              if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                event.preventDefault();
                if (!busy) onHome();
              }
            }}
            className={`flex min-h-[44px] items-center ${focus}`}
          >
            <PasskeyDfxLogo className="h-5 w-auto" idPrefix="dfxw" />
          </a>
          {glass ? (
            <span className="sr-only">{t('Wallet')}</span>
          ) : (
            <>
              <span className="h-4 w-px shrink-0 bg-white/20" aria-hidden="true" />
              <span className="text-[20px] font-semibold">{t('Wallet')}</span>
            </>
          )}
        </h1>
        {onReload && (
          <button
            data-glass={glass ? 'card-control' : undefined}
            className={`ml-auto inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-white/20 bg-white/10 disabled:cursor-not-allowed disabled:border-dfxGray-400 disabled:bg-dfxGray-400 disabled:text-dfxGray-800 ${focus}`}
            aria-label={t('Reload wallet')}
            aria-busy={reloading === true}
            data-testid="passkey-reload"
            disabled={busy}
            onClick={onReload}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className={`h-5 w-5 shrink-0 ${reloading ? 'motion-safe:animate-spin' : ''}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M20 12a8 8 0 1 1-2.34-5.66" />
              <path d="M20 4v4h-4" />
            </svg>
          </button>
        )}
        <button
          data-glass={glass ? 'card-control' : undefined}
          ref={settings}
          className={`relative ${onReload ? '' : 'ml-auto '}inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-md border border-white/20 bg-white/10 px-4 py-1 text-base font-normal leading-normal disabled:cursor-not-allowed disabled:border-dfxGray-400 disabled:bg-dfxGray-400 disabled:text-dfxGray-800 [@container(max-width:359px)]:!w-11 [@container(max-width:359px)]:!p-0 ${focus}`}
          disabled={busy}
          onClick={onSettings}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-5 w-5 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" />
          </svg>
          <span className="[@container(max-width:359px)]:sr-only">{t('Settings')}</span>
        </button>
      </div>
      {welcome ? (
        <>
          <div className="passkey-wallet-welcome" data-testid="passkey-welcome">
            <p className="text-4xl font-bold leading-[1.1]">{t('Welcome')}</p>
            <p className="text-[20px] font-semibold leading-[1.3] text-white/80">{t('Your wallet is ready')}</p>
          </div>
          <p className="passkey-wallet-access">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-5 w-5 shrink-0"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d={GLASS_PASSKEY_ICON} />
            </svg>
            {t('Only you have access to your Bitcoin')}
          </p>
        </>
      ) : (
        <>
          {glass && <p className="mt-5 text-[20px] font-semibold leading-[1.3]">{t('Welcome')}</p>}
          <p className={`${glass ? 'mt-3' : 'mt-8'} text-sm leading-[1.43] text-white/80`}>{t('Total balance')}</p>
          <button
            className={`mt-1 block min-h-[44px] max-w-full text-left ${focus}`}
            onClick={() => onExpandedChange(!expanded)}
          >
            <span className="sr-only">{t('Total balance')} </span>
            {formatted === undefined ? (
              <span className="mt-1 block text-lg font-semibold text-white/80">
                {t(syncing ? 'Syncing…' : 'Not available yet')}
              </span>
            ) : (
              <span className="flex items-baseline gap-1 whitespace-nowrap">
                <span className="text-4xl font-bold leading-[1.1] sm:text-5xl">
                  {formatted.slice(0, lastSeparator)}
                </span>
                <span className="text-xl font-normal leading-normal">
                  <span>{formatted.slice(lastSeparator)}</span> <span>{currencySymbol(currency)}</span>
                </span>
              </span>
            )}
            {formatted !== undefined && testValue && (
              <span data-testid="passkey-test-value" className="block text-sm leading-[1.43] text-white/80">
                {t(TEST_VALUE_HINT)}
              </span>
            )}
          </button>
          {(expanded || chartAlways) && chart ? <div className="mt-[20px]">{chart}</div> : null}
          {collapsible && (
            <button
              data-glass={glass ? 'card-fold' : undefined}
              aria-expanded={expanded}
              aria-controls="passkey-wallet-details"
              className={`-mx-[20px] -mb-[20px] mt-[20px] flex min-h-[48px] w-[calc(100%+40px)] items-center justify-between gap-3 border-t border-white/20 bg-black/20 px-[20px] text-base font-normal ${focus}`}
              onClick={() => onExpandedChange(!expanded)}
            >
              {t(expanded ? 'Hide wallet' : 'Show wallet')}
              <span
                aria-hidden="true"
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/10 motion-safe:transition-transform motion-safe:duration-[240ms] ${
                  expanded ? 'rotate-180' : ''
                }`}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </span>
            </button>
          )}
        </>
      )}
    </header>
  );
}
