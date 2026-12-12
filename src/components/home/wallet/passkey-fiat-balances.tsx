import type { useWalletApi, WalletFiatBalance, WalletFiatBalanceCurrency, WalletFiatBalances } from '@dfx.swiss/react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatMoney } from './passkey-price';

// EUR and CHF balances of the linked DFX account, as wallet-api answers GET /v1/wallet/fiat from its own database
// (the DFX API order routes place the orders behind them; nothing here reads a balance from the DFX API). Amounts
// arrive as decimal strings with two places and are only formatted here; available, reserved and pending stay apart,
// as wallet-api sends them. The types are those of the wallet-api client.

export type FiatBalanceCurrency = WalletFiatBalanceCurrency;

// The currencies of the balances, in the order wallet-api sends them.
export const FIAT_CURRENCIES: FiatBalanceCurrency[] = ['EUR', 'CHF'];

// ok: synced; stale: the last sync is older than its limit; notLinked: no DFX account is linked yet; notSynced: the
// account is linked and the first sync has not finished. notLinked and notSynced come without balances.
export type FiatBalanceState = WalletFiatBalances['state'];

export type FiatBalance = WalletFiatBalance;

export type FiatBalances = WalletFiatBalances;

export type FiatAction = 'deposit' | 'buy' | 'sell' | 'payout';

export const FIAT_ACTIONS: FiatAction[] = ['deposit', 'buy', 'sell', 'payout'];

const ACTION_LABELS: Record<FiatAction, string> = {
  deposit: 'Deposit',
  buy: 'Buy',
  sell: 'Sell',
  payout: 'Pay out',
};

const STATE_NOTES: Record<Exclude<FiatBalanceState, 'ok'>, string> = {
  stale: 'These balances may not be up to date.',
  notLinked: 'Your DFX account is not linked to this wallet yet. An action below signs you in to DFX.',
  notSynced: 'Your balances are being loaded.',
};

// wallet-api answers 403 with this code while its own fiatBalances switch is off (WalletFeatureGuard of
// DFXswiss/wallet-api, like every switched-off feature); the section then shows nothing.
export const WALLET_FEATURE_DISABLED = 'WalletFeatureDisabled';

// undefined: still loading; 'failed': wallet-api did not answer with balances; 'off': wallet-api has them switched off.
export type ShownFiatBalances = FiatBalances | 'failed' | 'off' | undefined;

// The call of useWalletApi (@dfx.swiss/react) that reads GET /v1/wallet/fiat.
export type FiatBalanceReader = Pick<ReturnType<typeof useWalletApi>, 'getFiatBalances'>;

// An answer without a list of balances is no answer of GET /v1/wallet/fiat; the section then shows it as failed.
export async function loadFiatBalances(api: FiatBalanceReader): Promise<FiatBalances | 'off'> {
  let answer: FiatBalances;
  try {
    answer = await api.getFiatBalances();
  } catch (caught) {
    if ((caught as { code?: unknown } | undefined)?.code === WALLET_FEATURE_DISABLED) return 'off';
    throw caught;
  }
  if (!Array.isArray((answer as Partial<FiatBalances> | null)?.balances)) {
    throw new Error('wallet-api answered without balances');
  }
  return answer;
}

// The query of the order page of one action for one currency (fiat-balance.screen.tsx on WALLET_FIAT_BALANCE, a wallet
// page). The wallet opens it after the DFX login, like the buy and sell pages.
export function fiatOrderSearch(action: FiatAction, currency: FiatBalanceCurrency): `?${string}` {
  return `?action=${action}&currency=${currency}`;
}

// One row per currency. notLinked and notSynced come without balances; the row then shows no amounts, but keeps its
// actions: an action signs in to DFX and opens the order page. Linking the DFX account to the wallet (wallet-api's
// PUT /v1/wallet/dfx-link behind its switch dfxHistory) comes with the merged business history (#1804, switch
// walletBusinessHistory), not with this section.
function rowsOf(balances: FiatBalances): { currency: FiatBalanceCurrency; balance?: FiatBalance }[] {
  if (balances.balances.length > 0)
    return balances.balances.map((balance) => ({ currency: balance.currency, balance }));
  return FIAT_CURRENCIES.map((currency) => ({ currency }));
}

// The action whose DFX sign-in is running: its button says so, and every action waits for it.
export interface FiatPendingAction {
  action: FiatAction;
  currency: FiatBalanceCurrency;
}

interface PasskeyFiatBalancesProps {
  balances: ShownFiatBalances;
  busy?: boolean;
  pending?: FiatPendingAction;
  // The last DFX sign-in failed; the wallet itself is fine.
  dfxUnreachable?: boolean;
  onAction: (action: FiatAction, currency: FiatBalanceCurrency) => void;
}

export default function PasskeyFiatBalances({
  balances,
  busy,
  pending,
  dfxUnreachable,
  onAction,
}: PasskeyFiatBalancesProps): JSX.Element | null {
  const { translate, locale } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);

  if (balances === 'off') return null;

  function body(balances: Exclude<ShownFiatBalances, 'off'>): JSX.Element {
    if (balances === undefined) {
      return <p className="px-4 py-3 text-dfxGray-800">{t('Loading balances…')}</p>;
    }
    if (balances === 'failed') {
      return (
        <p role="alert" className="px-4 py-3 text-dfxRed-150">
          {t('Balances are not available right now.')}
        </p>
      );
    }
    return (
      <>
        {balances.state !== 'ok' && (
          <p data-testid="passkey-fiat-state" className="px-4 pt-3 text-sm text-dfxGray-800">
            {t(STATE_NOTES[balances.state])}
          </p>
        )}
        <ul>
          {rowsOf(balances).map(({ currency, balance }) => (
            <li key={currency} aria-label={currency} className="border-b border-dfxGray-400 px-4 py-3 last:border-b-0">
              <div className="flex items-baseline justify-between gap-2">
                <b className="font-semibold">{currency}</b>
                {balance && (
                  <span className="text-[20px] font-bold" data-testid={`passkey-fiat-available-${currency}`}>
                    {formatMoney(Number(balance.available), currency, locale)}
                  </span>
                )}
              </div>
              {balance && (
                <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-2 text-sm leading-[1.43] text-dfxBlue-400">
                  <dt>{t('Available')}</dt>
                  <dd className="text-right">{formatMoney(Number(balance.available), currency, locale)}</dd>
                  <dt>{t('Reserved')}</dt>
                  <dd className="text-right">{formatMoney(Number(balance.reserved), currency, locale)}</dd>
                  <dt>{t('Pending')}</dt>
                  <dd className="text-right">{formatMoney(Number(balance.pending), currency, locale)}</dd>
                </dl>
              )}
              <div className="mt-3 grid grid-cols-4 gap-2">
                {FIAT_ACTIONS.map((action) => {
                  const opening = pending?.action === action && pending.currency === currency;
                  return (
                    <button
                      key={action}
                      disabled={busy || pending !== undefined}
                      aria-busy={opening || undefined}
                      aria-label={`${t(ACTION_LABELS[action])} ${currency}`}
                      className="min-h-[44px] rounded-[12px] bg-white px-1 text-sm font-medium text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:text-dfxGray-700"
                      onClick={() => onAction(action, currency)}
                    >
                      {t(opening ? 'Opening…' : ACTION_LABELS[action])}
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      </>
    );
  }

  return (
    <section aria-labelledby="passkey-fiat-title" className="mt-6">
      <h2 id="passkey-fiat-title" className="mb-2 text-[20px] font-bold leading-[1.3]">
        {t('Cash balances')}
      </h2>
      {dfxUnreachable && (
        <div role="alert" data-testid="passkey-fiat-dfx" className="mb-2 px-1 text-dfxRed-150">
          <p className="font-semibold">{t('DFX could not be reached')}</p>
          <p className="text-sm">{t('Your wallet is fine. Try again in a moment.')}</p>
        </div>
      )}
      <div className="overflow-hidden rounded-[16px] bg-dfxGray-300">{body(balances)}</div>
    </section>
  );
}
