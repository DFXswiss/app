import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  formatAssetBalance,
  formatFiatHolding,
  isFiatHoldingRow,
  type FiatHoldingCurrency,
  type ShownPortfolioRow,
} from './passkey-portfolio';
import { SYNCING } from './passkey-portfolio-chart';
import { formatMoney, type WalletCurrency } from './passkey-price';

interface PasskeyAssetListProps {
  // The holdings as `assetRows` reads them (registry assets and fiat balances); undefined while loading or after a
  // failure. Only the fields of `ShownPortfolioRow` are read, so the offline view passes its display copy as it is.
  rows?: ShownPortfolioRow[];
  failed?: boolean;
  currency: WalletCurrency;
}

const FIAT_NAMES: Record<FiatHoldingCurrency, string> = { EUR: 'Euro', CHF: 'Swiss franc' };

// The assets of the central registry and the fiat balances with their balance and value, as wallet-api names them. A
// holding that is still syncing says so instead of showing a zero.
export default function PasskeyAssetList({ rows, failed, currency }: PasskeyAssetListProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);

  let body: JSX.Element;
  if (rows && rows.length > 0) {
    body = (
      <ul>
        {rows.map((row) => {
          const { holding } = row;
          let fiat: FiatHoldingCurrency | undefined;
          let title: string;
          let subtitle: string;
          let balance: string;
          if (isFiatHoldingRow(row)) {
            fiat = row.fiat;
            title = t(FIAT_NAMES[row.fiat]);
            subtitle = t('Cash balance');
            balance = holding.balance === null ? t(SYNCING) : formatFiatHolding(holding.balance, row.fiat, locale);
          } else {
            title = row.asset.name;
            subtitle = row.network?.name ?? row.asset.network;
            balance = holding.balance === null ? t(SYNCING) : formatAssetBalance(holding.balance, row.asset);
          }
          // A fiat balance shown in its own currency already is its value: no second line with the same amount.
          const showValue = holding.value !== null && fiat !== currency;
          return (
            <li
              key={`${holding.assetId}:${holding.source}`}
              data-testid="passkey-asset-row"
              data-state={holding.state}
              data-source={holding.source}
              className="flex min-h-[60px] items-center justify-between gap-2 border-b border-dfxGray-400 px-4 py-3 last:border-b-0"
            >
              <div className="min-w-0">
                <b className="font-semibold">{title}</b>
                <p className="text-sm leading-[1.43] text-dfxBlue-400">{subtitle}</p>
              </div>
              <div className="text-right">
                <div>{balance}</div>
                {showValue && (
                  <div className="text-sm leading-[1.43] text-dfxBlue-400">
                    {formatMoney(holding.value as number, currency, locale)}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    );
  } else if (rows) {
    body = <p className="px-4 py-4 text-dfxGray-800">{t('No assets yet')}</p>;
  } else if (failed) {
    body = (
      <p data-testid="passkey-assets-error" className="px-4 py-4 text-dfxGray-800">
        {t('Assets not available')}
      </p>
    );
  } else {
    body = (
      <div data-testid="passkey-assets-skeleton" aria-busy="true" className="h-[60px] animate-pulse bg-dfxGray-400/40">
        <span className="sr-only">{t('Loading assets')}</span>
      </div>
    );
  }

  return (
    <section aria-labelledby="passkey-assets-heading" className="mt-6">
      <h2 id="passkey-assets-heading" className="mb-2 text-[20px] font-bold leading-[1.3]">
        {t('Your assets')}
      </h2>
      <div className="overflow-hidden rounded-[16px] bg-dfxGray-300">{body}</div>
    </section>
  );
}
