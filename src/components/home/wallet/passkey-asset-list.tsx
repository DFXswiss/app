import { AssetIconSize, AssetIconVariant, DfxAssetIcon } from '@dfx.swiss/react-components';
import { Fragment, useContext, useId, useState, type JSX, type ReactNode } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import { addressGroups } from './passkey-bitcoin';
import {
  fiatHoldingCurrency,
  formatAssetBalance,
  formatFiatHolding,
  type FiatHoldingCurrency,
  type HoldingNetwork,
  type HoldingRow,
} from './passkey-portfolio';
import { GlassDesignContext } from './passkey-glass/context';
import { GlassFold } from './passkey-glass/fold';
import { CopyIconButton, GlassIcon } from './passkey-glass/page-parts';
import { GlassReveal } from './passkey-glass/reveal';
import PasskeyOnchainIcon from './passkey-onchain-icon';
import { SYNCING } from './passkey-portfolio-chart';
import { formatMoney, type WalletCurrency } from './passkey-price';

// A receive address as the expanded asset row shows it: the address with the name of its network, or the sentence that
// says why it cannot be shown.
export type AssetAddress = { label: string; address: string } | { label: string; error: string };

// The addresses the open wallet can show in its asset rows (none in the offline view, none without keys).
export interface AssetAddresses {
  // The key of the wallet's address on this registry network, undefined where it has none; networks with one key share
  // one address. On Mainnet it is the network's family, on Testnet the network itself.
  keyOf: (network: string, family: string | undefined) => string | undefined;
  // Derives the address of a key; read only while the row of an asset on a network with that key is expanded.
  read: (key: string) => AssetAddress;
  // A note under the address of a key, for example that all Bitcoin addresses are used.
  note?: (key: string) => ReactNode;
  onCopy: (address: string) => void;
  // Glass design: opens the Receive page with the QR code of the address of a key, where there is one.
  onShowCode?: (key: string) => (() => void) | undefined;
}

interface PasskeyAssetListProps {
  // One row per asset, as `holdingRows` reads them; undefined while loading, after a failure, or where wallet-api
  // answers no holdings. The offline view passes the holdings of its display copy, without networks.
  rows?: HoldingRow[];
  failed?: boolean;
  currency: WalletCurrency;
  // The balances alone, without a value in `currency`: the test coins of Testnet have none.
  balancesOnly?: boolean;
  addresses?: AssetAddresses;
}

const QR_ICON = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18v2M18 18h2v2h-2z';
const ASSET_PREVIEW = 2;
const FIAT_NAMES: Record<FiatHoldingCurrency, string> = { EUR: 'Euro', CHF: 'Swiss franc' };

// The icon the app's asset selectors show for a symbol (an asset's or a fiat currency's; they name the variant by the
// symbol, as `assetIconFunc` of the sell page does), or undefined when the icon set has none for it.
export function knownAssetIcon(symbol: string): AssetIconVariant | undefined {
  return (Object.values(AssetIconVariant) as string[]).includes(symbol) ? (symbol as AssetIconVariant) : undefined;
}

// The icon of an asset. Without a label it is decorative, because the name shows next to it; with a label it stands in
// for the name and carries it as its accessible name.
function AssetIcon({ icon, label }: { icon: AssetIconVariant; label?: string }): JSX.Element {
  const name = label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label };
  return (
    <span
      data-testid="passkey-asset-icon"
      data-icon={icon}
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center"
      {...name}
    >
      <DfxAssetIcon asset={icon} size={AssetIconSize.MD} />
    </span>
  );
}

function CopyIcon(): JSX.Element {
  return (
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
      <path d="M9 9h10v10H9zM5 15V5h10" />
    </svg>
  );
}

// An address in the details of a row, read only once the row is expanded; the icon that stands in for its label.
interface AddressView {
  key: string;
  read: () => AssetAddress;
  note?: ReactNode;
  onCopy: (address: string) => void;
  onShowCode?: () => void;
  labelIcon?: AssetIconVariant;
}

// What one row of the list shows, whether an asset or a fiat balance.
interface RowView {
  key: string;
  attrs: Record<string, string | undefined>;
  title: string;
  subtitle?: string;
  icon?: AssetIconVariant;
  // The right side: the balance and its value, or that it is syncing.
  right: ReactNode;
  // What the row expands to: the balance on each network of the asset, and the addresses of the wallet on them, one
  // per address key.
  details?: { networks: HoldingNetwork[]; addresses: AddressView[] };
}

// Reads the addresses of a row only once the row is opened (GlassReveal, `late`).
function PanelContent({ content }: { content: () => JSX.Element }): JSX.Element {
  return content();
}

const ROW_HEADER = 'grid min-h-[60px] w-full items-center gap-2 px-4 py-3 text-left';
const SMALL = 'block text-sm leading-[1.43] text-dfxBlue-400';
// The columns of a row (the icon, the name, the value, the chevron) share its width on every screen, from
// 320 px up and with the longer German texts. The name's column is never narrower than its longest word, so the name
// never runs into the value; the value's column takes what is left, up to the value's whole width, so a balance and
// its unit stay on one line wherever they fit; only then does the value wrap, inside its own column: a sentence at its
// spaces, a balance between amount and unit. Whatever the value leaves goes to the name. The value keeps 8 px more
// distance to the name than the icon has (16 px in all).
export function rowColumns(icon: boolean, trailing: boolean): string {
  if (icon && trailing) return 'grid-cols-[auto_minmax(min-content,1fr)_minmax(0,max-content)_auto]';
  if (icon) return 'grid-cols-[auto_minmax(min-content,1fr)_minmax(0,max-content)]';
  if (trailing) return 'grid-cols-[minmax(min-content,1fr)_minmax(0,max-content)_auto]';
  return 'grid-cols-[minmax(min-content,1fr)_minmax(0,max-content)]';
}
export const ROW_NAME = 'block min-w-0 break-words';
export const ROW_VALUE = 'block min-w-0 pl-2 text-right break-words';

// The assets and the fiat balances with their balance and value, one row per asset over all its networks, as wallet-api
// names and orders them, on Mainnet and on Testnet alike. An asset that is still syncing on one of its networks says so
// instead of showing an amount. The row of an asset expands, collapsed at first, to its balance on each network and to
// the wallet's address on them with a copy button; nowhere else does the list name a network.
export default function PasskeyAssetList({
  rows,
  failed,
  currency,
  balancesOnly,
  addresses,
}: PasskeyAssetListProps): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const { translate, locale } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  const listId = useId();

  function toggle(key: string): void {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // Switch walletAssetIcons: each row starts with the icon of its asset (a neutral circle for an asset the icon set
  // lacks), and the expanded row of native BTC on a Bitcoin network shows the Bitcoin icon in place of the label over
  // the address.
  const icons = FeatureFlags.walletAssetIcons;

  // The balance and its value on the right of a row or of a network line.
  function amounts(balance: string, value: number | null): JSX.Element {
    return (
      <>
        <span className="block">{balance}</span>
        {value !== null && !balancesOnly && <span className={SMALL}>{formatMoney(value, currency, locale)}</span>}
      </>
    );
  }

  // The balance of an asset on one of its networks, in the unit it has there.
  function networkLine({ id, name, unit, part }: HoldingNetwork): JSX.Element {
    let shown: ReactNode;
    if (part.state === 'syncing' || part.balance === null) shown = t(SYNCING);
    else if (unit === undefined) shown = t('Not available yet');
    else shown = amounts(formatAssetBalance(part.balance, unit), part.value);
    return (
      <li
        key={`${part.assetId}:${part.source}`}
        data-testid="passkey-asset-network"
        data-network={id}
        data-state={part.state}
        className="flex min-h-[44px] items-center justify-between gap-3 text-sm leading-[1.43]"
      >
        <span className="min-w-0 break-words">{name}</span>
        <span className="min-w-0 break-words text-right">{shown}</span>
      </li>
    );
  }

  // `id`: none in the glass design, whose GlassReveal around the panel carries it.
  function detailsPanel(id: string | undefined, title: string, details: NonNullable<RowView['details']>): JSX.Element {
    return (
      <div id={id} data-testid="passkey-asset-details" className="border-t border-dfxGray-400">
        <ul className="px-4 py-2">{details.networks.map(networkLine)}</ul>
        {details.addresses.map((address) => (
          <Fragment key={address.key}>{addressPanel(title, address, details.networks.length > 1)}</Fragment>
        ))}
      </div>
    );
  }

  // `several`: the asset is on more than one network, so an address names its own, also where it is the only one known.
  function addressPanel(title: string, expand: AddressView, several: boolean): JSX.Element {
    const row = expand.read();
    if (glass) {
      // On one network the address names no kind of address: On-Chain, Spark and Lightning belong to Receive.
      const name = several ? row.label : title;
      return (
        <div data-testid="passkey-asset-address">
          <div className="flex min-h-[60px] items-center gap-1 px-4 py-2">
            <div className="min-w-0 flex-1">
              <b className="text-sm font-semibold">{several ? row.label : t('Address')}</b>
              {'address' in row ? (
                <p
                  className="break-words font-mono text-sm leading-[1.43] [font-feature-settings:'calt'_0]"
                  aria-label={row.address}
                >
                  {addressGroups(row.address).join(' ')}
                </p>
              ) : (
                <p className="text-sm leading-[1.43] text-dfxRedBlue-400">{row.error}</p>
              )}
            </div>
            {'address' in row && (
              <>
                {expand.onShowCode && (
                  <button
                    type="button"
                    className="passkey-icon-button"
                    aria-label={`${t('Show QR code')} ${name}`}
                    onClick={expand.onShowCode}
                  >
                    <GlassIcon path={QR_ICON} className="h-5 w-5" />
                  </button>
                )}
                <CopyIconButton name={`${t('Copy address')} ${name}`} onCopy={() => expand.onCopy(row.address)} />
              </>
            )}
          </div>
          {expand.note}
        </div>
      );
    }
    return (
      <div data-testid="passkey-asset-address" className="border-t border-dfxGray-400">
        <div className="flex min-h-[60px] items-center justify-between gap-3 px-4 py-2">
          <div className="min-w-0">
            {expand.labelIcon ? (
              <AssetIcon icon={expand.labelIcon} label={row.label} />
            ) : (
              <b className="font-medium">{row.label}</b>
            )}
            {/* The Spark address is no on-chain address: it gets no chain. */}
            {'address' in row && expand.key !== 'spark' && <PasskeyOnchainIcon className="ml-1" />}
            {'address' in row ? (
              <p
                className="truncate font-mono text-sm leading-[1.43] text-dfxBlue-400 [font-feature-settings:'calt'_0]"
                title={row.address}
              >
                {row.address.slice(0, 10)}…{row.address.slice(-8)}
              </p>
            ) : (
              <p className="text-sm leading-[1.43] text-dfxRedBlue-400">{row.error}</p>
            )}
          </div>
          {'address' in row && (
            <button
              type="button"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
              aria-label={`${t('Copy address')} ${row.label}`}
              onClick={() => expand.onCopy(row.address)}
            >
              <CopyIcon />
            </button>
          )}
        </div>
        {expand.note}
      </div>
    );
  }

  // The one row of the list, for every source.
  function rowOf(view: RowView, index: number): JSX.Element {
    const { details } = view;
    const open = details !== undefined && expanded.has(view.key);
    const panelId = `passkey-asset-details-${index}`;
    const columns = rowColumns(icons, details !== undefined);
    const content = (
      <>
        {icons &&
          (view.icon ? (
            <AssetIcon icon={view.icon} />
          ) : (
            <span
              data-testid="passkey-asset-icon-placeholder"
              aria-hidden="true"
              className="h-6 w-6 shrink-0 rounded-full bg-dfxGray-400"
            />
          ))}
        <span data-testid="passkey-asset-name" className={ROW_NAME}>
          <b className="font-semibold">{view.title}</b>
          {view.subtitle !== undefined && <span className={SMALL}>{view.subtitle}</span>}
        </span>
        {view.right}
      </>
    );
    return (
      <li
        key={view.key}
        data-testid="passkey-asset-row"
        {...view.attrs}
        className="border-b border-dfxGray-400 last:border-b-0"
      >
        {details ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            className={`${ROW_HEADER} ${columns} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]`}
            onClick={() => toggle(view.key)}
          >
            {content}
            <svg
              viewBox="0 0 24 24"
              className={`h-5 w-5 shrink-0 text-dfxBlue-400 ${
                glass
                  ? 'passkey-turn'
                  : `motion-safe:transition-transform motion-safe:duration-[240ms] ${open ? 'rotate-180' : ''}`
              }`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        ) : (
          <div className={`${ROW_HEADER} ${columns}`}>{content}</div>
        )}
        {glass && details ? (
          <GlassReveal id={panelId} open={open} late>
            <PanelContent content={() => detailsPanel(undefined, view.title, details)} />
          </GlassReveal>
        ) : (
          open && details && detailsPanel(panelId, view.title, details)
        )}
      </li>
    );
  }

  // The wallet's addresses on the networks of an asset, one per key: all EVM chains share one.
  function addressViews(networks: HoldingNetwork[], icon: AssetIconVariant | undefined): AddressView[] {
    if (!addresses) return [];
    const keys = networks.flatMap(({ id, family }) => addresses.keyOf(id, family) ?? []);
    return [...new Set(keys)].map((key) => ({
      key,
      read: () => addresses.read(key),
      note: addresses.note?.(key),
      onCopy: addresses.onCopy,
      onShowCode: addresses.onShowCode?.(key),
      // The label names the kind of address; only the Bitcoin icon depicts it (family bitcoin). Every other one, such as
      // the EVM address all EVM chains share, keeps its label.
      labelIcon: key === 'bitcoin' && icon === AssetIconVariant.BTC ? icon : undefined,
    }));
  }

  // An asset of the portfolio or a fiat balance: the sum wallet-api answers over all its networks.
  function holdingView({ holding, networks }: HoldingRow): RowView {
    const fiat = fiatHoldingCurrency(holding.asset);
    const icon = icons ? knownAssetIcon(holding.symbol) : undefined;
    let shown = <span className="block">{t(SYNCING)}</span>;
    // While a network of the asset syncs, no amount stands there as if it were complete.
    if (holding.state !== 'syncing' && holding.balance !== null) {
      shown = amounts(
        fiat
          ? formatFiatHolding(holding.balance, holding.decimals, fiat, locale)
          : formatAssetBalance(holding.balance, holding),
        // A fiat balance shown in its own currency already is its value: no second line with the same amount.
        fiat === currency ? null : holding.value,
      );
    }
    return {
      key: holding.asset,
      attrs: { 'data-state': holding.state, 'data-asset': holding.asset },
      title: fiat ? t(FIAT_NAMES[fiat]) : holding.name,
      subtitle: fiat && t('Cash balance'),
      icon,
      right: (
        <span data-testid="passkey-asset-value" className={ROW_VALUE}>
          {shown}
        </span>
      ),
      details: networks && { networks, addresses: addressViews(networks, icon) },
    };
  }

  // The glass list shows the first two assets; from the third on it folds.
  function listOf(views: RowView[]): JSX.Element {
    const folds = Boolean(glass) && views.length > ASSET_PREVIEW;
    return (
      <>
        <ul id={listId}>{(folds && !all ? views.slice(0, ASSET_PREVIEW) : views).map(rowOf)}</ul>
        {folds && <GlassFold expanded={all} controls={listId} onToggle={() => setAll(!all)} />}
      </>
    );
  }

  let body: JSX.Element;
  if (rows && rows.length > 0) {
    body = listOf(rows.map(holdingView));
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
