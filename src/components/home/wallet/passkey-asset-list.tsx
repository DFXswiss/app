import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatAssetBalance, type AssetRow } from './passkey-portfolio';
import { SYNCING } from './passkey-portfolio-chart';
import { formatMoney, type WalletCurrency } from './passkey-price';

interface PasskeyAssetListProps {
  // The registry assets the account holds, as `assetRows` reads them; undefined while loading or after a failure.
  rows?: AssetRow[];
  failed?: boolean;
  currency: WalletCurrency;
}

// The assets of the central registry with their balance and value, as wallet-api names them. A holding
// that is still syncing says so instead of showing a zero.
export default function PasskeyAssetList({ rows, failed, currency }: PasskeyAssetListProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);

  let body: JSX.Element;
  if (rows && rows.length > 0) {
    body = (
      <ul>
        {rows.map(({ asset, network, holding }) => (
          <li
            key={`${asset.id}:${holding.source}`}
            data-testid="passkey-asset-row"
            data-state={holding.state}
            className="flex min-h-[60px] items-center justify-between gap-2 border-b border-dfxGray-400 px-4 py-3 last:border-b-0"
          >
            <div className="min-w-0">
              <b className="font-semibold">{asset.name}</b>
              <p className="text-sm leading-[1.43] text-dfxBlue-400">{network?.name ?? asset.network}</p>
            </div>
            <div className="text-right">
              <div>{holding.balance === null ? t(SYNCING) : formatAssetBalance(holding.balance, asset)}</div>
              {holding.value !== null && (
                <div className="text-sm leading-[1.43] text-dfxBlue-400">
                  {formatMoney(holding.value, currency, locale)}
                </div>
              )}
            </div>
          </li>
        ))}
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
