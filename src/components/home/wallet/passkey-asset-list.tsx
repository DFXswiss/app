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

// The receive address of a network family as the expanded asset row shows it: the address with the name of its
// network, or the sentence that says why it cannot be shown.
export type AssetAddress = { label: string; address: string } | { label: string; error: string };

// The addresses the open wallet can show in its asset rows (none in the offline view, none without keys).
export interface AssetAddresses {
  // Whether the wallet has an address on this registry network of this family; a fiat balance has none.
  offers: (network: string, family: string) => boolean;
  // Derives the address of a family; read only while the row of an asset on a network of that family is expanded.
  read: (family: string) => AssetAddress;
  // A note under the address of a family, for example that all Bitcoin addresses are used.
  note?: (family: string) => ReactNode;
  onCopy: (address: string) => void;
  // Glass design: opens the Receive page with the QR code of a family's address, where there is one.
  onShowCode?: (family: string) => (() => void) | undefined;
}

// One asset row a network adapter feeds directly (Testnet of Expert mode: Bitcoin Testnet (Mutinynet) and Waystone),
// not from the portfolio of Mainnet but drawn by the same row: the asset's icon, its name and network, its balance, and
// - once the network named the wallet's address - the same expansion to that address with Copy. Each row has its own
// state, so one network failing never touches another one. Texts are translated by the caller.
export interface NetworkAssetItem {
  network: string;
  title: string;
  subtitle: string;
  // The asset's symbol for its icon (switch walletAssetIcons), as a registry row names it.
  symbol?: string;
  state: 'loading' | 'ready' | 'unavailable' | 'error';
  // ready: the balance.
  balance?: string;
  // ready: a second line under the balance; unavailable or error: why.
  detail?: string;
  // ready: the wallet's receive address on this network, which the row expands to. `family` names the kind of address
  // (an on-chain one gets the chain mark).
  address?: { family: string; label: string; address: string };
  // error: Try again.
  onRetry?: () => void;
}

interface PasskeyAssetListProps {
  // One row per asset, as `holdingRows` reads them; undefined while loading, after a failure, or where wallet-api
  // answers no holdings. The offline view passes the holdings of its display copy, without networks.
  rows?: HoldingRow[];
  failed?: boolean;
  currency: WalletCurrency;
  addresses?: AssetAddresses;
  // The rows of network adapters (Testnet); with them the list shows only these rows. Copy of their addresses.
  networkRows?: NetworkAssetItem[];
  onCopyAddress?: (address: string) => void;
}

const QR_ICON = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18v2M18 18h2v2h-2z';
const ASSET_PREVIEW = 2;
const FIAT_NAMES: Record<FiatHoldingCurrency, string> = { EUR: 'Euro', CHF: 'Swiss franc' };

// The icon the app's asset selectors show for a symbol (an asset's or a fiat currency's; they name the variant by the
// symbol, as `assetIconFunc` of the sell page does), or undefined when the icon set has none for it.
export function knownAssetIcon(symbol: string): AssetIconVariant | undefined {
  return (Object.values(AssetIconVariant) as string[]).includes(symbol) ? (symbol as AssetIconVariant) : undefined;
}

// Whether a subtitle only repeats the title (for example the network Bitcoin under the asset Bitcoin).
export function repeatsTitle(title: string, subtitle: string): boolean {
  return title.trim().toLowerCase() === subtitle.trim().toLowerCase();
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
  family: string;
  read: () => AssetAddress;
  note?: ReactNode;
  onCopy: (address: string) => void;
  onShowCode?: () => void;
  labelIcon?: AssetIconVariant;
}

// What one row of the list shows, whatever its source (an asset of the portfolio, a fiat balance, a network adapter).
interface RowView {
  key: string;
  attrs: Record<string, string | undefined>;
  title: string;
  subtitle?: string;
  icon?: AssetIconVariant;
  // The right side: the balance and its value, or the state of the row.
  right: ReactNode;
  // What the row expands to: the balance on each network of the asset, and the addresses of the wallet on them, one
  // per network family.
  details?: { networks: HoldingNetwork[]; addresses: AddressView[] };
  // A line of its own under the name, from the name's column to the end of the row, only on a row that does not
  // expand: the error of a network row with its Try again. A sentence and a button beside the name and the value
  // would leave the sentence a column of a few letters on a phone.
  below?: ReactNode;
}

// Reads the addresses of a row only once the row is opened (GlassReveal, `late`).
function PanelContent({ content }: { content: () => JSX.Element }): JSX.Element {
  return content();
}

// The line of `below`: from the name's column (the second with icons, the first without) to the end of the row.
export function belowColumns(icon: boolean): string {
  return icon ? 'col-[2/-1]' : 'col-span-full';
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
// names and orders them, or the rows of Testnet's network adapters. An asset that is still syncing on one of its
// networks says so instead of showing an amount. The row of an asset expands, collapsed at first, to its balance on each
// network and to the wallet's address on them with a copy button; nowhere else does the overview name a network.
export default function PasskeyAssetList({
  rows,
  failed,
  currency,
  addresses,
  networkRows,
  onCopyAddress,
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
  // lacks), a subtitle that only repeats the name is left out, and the expanded row of native BTC on a Bitcoin network
  // shows the Bitcoin icon in place of the label over the address.
  const icons = FeatureFlags.walletAssetIcons;

  // The balance and its value on the right of a row or of a network line.
  function amounts(balance: string, value: number | null): JSX.Element {
    return (
      <>
        <span className="block">{balance}</span>
        {value !== null && <span className={SMALL}>{formatMoney(value, currency, locale)}</span>}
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
        {details.networks.length > 0 && <ul className="px-4 py-2">{details.networks.map(networkLine)}</ul>}
        {details.addresses.map((address, index) => (
          <Fragment key={address.family}>
            {addressPanel(title, address, details.addresses.length > 1, details.networks.length > 0 || index > 0)}
          </Fragment>
        ))}
      </div>
    );
  }

  // `several`: the asset has addresses of more than one family, so each one names its family. `line`: something stands
  // above it.
  function addressPanel(title: string, expand: AddressView, several: boolean, line: boolean): JSX.Element {
    const row = expand.read();
    if (glass) {
      // One address names no kind of address: On-Chain, Spark and Lightning belong to Receive.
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
      <div data-testid="passkey-asset-address" className={line ? 'border-t border-dfxGray-400' : undefined}>
        <div className="flex min-h-[60px] items-center justify-between gap-3 px-4 py-2">
          <div className="min-w-0">
            {expand.labelIcon ? (
              <AssetIcon icon={expand.labelIcon} label={row.label} />
            ) : (
              <b className="font-medium">{row.label}</b>
            )}
            {/* The Spark address is no on-chain address: it gets no chain. */}
            {'address' in row && expand.family !== 'spark' && <PasskeyOnchainIcon className="ml-1" />}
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
    const showSubtitle =
      view.subtitle !== undefined && ((!icons && !glass) || !repeatsTitle(view.title, view.subtitle));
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
          {showSubtitle && <span className={SMALL}>{view.subtitle}</span>}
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
          <div className={`${ROW_HEADER} ${columns}`}>
            {content}
            {view.below}
          </div>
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

  // The wallet's addresses on the networks of an asset, one per family: all EVM chains share one.
  function addressViews(networks: HoldingNetwork[], icon: AssetIconVariant | undefined): AddressView[] {
    if (!addresses) return [];
    const families = networks.flatMap(({ id, family }) =>
      family !== undefined && addresses.offers(id, family) ? [family] : [],
    );
    return [...new Set(families)].map((family) => ({
      family,
      read: () => addresses.read(family),
      note: addresses.note?.(family),
      onCopy: addresses.onCopy,
      onShowCode: addresses.onShowCode?.(family),
      // The label names the address family; only the Bitcoin icon depicts it (family bitcoin). Every other family, such
      // as the EVM address all EVM chains share, keeps its label.
      labelIcon: family === 'bitcoin' && icon === AssetIconVariant.BTC ? icon : undefined,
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

  // A row of a network adapter (Testnet): the same row, its state on the right where it shows no balance.
  function networkView(item: NetworkAssetItem): RowView {
    const icon = icons && item.symbol ? knownAssetIcon(item.symbol) : undefined;
    let right: ReactNode;
    let below: ReactNode;
    if (item.state === 'ready') {
      right = (
        <span data-testid="passkey-asset-value" className={ROW_VALUE}>
          <span data-testid="passkey-asset-balance" className="block">
            {item.balance}
          </span>
          {item.detail && <span className={SMALL}>{item.detail}</span>}
        </span>
      );
    } else if (item.state === 'error') {
      // The value's cell stays empty; the sentence and Try again take a line of their own under the name.
      right = <span data-testid="passkey-asset-value" aria-hidden="true" className={ROW_VALUE} />;
      below = (
        <div
          data-testid="passkey-asset-error"
          className={`${belowColumns(icons)} flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2`}
        >
          <span
            role="alert"
            className="min-w-0 flex-[1_1_12rem] break-words text-sm leading-[1.43] text-dfxRedBlue-400"
          >
            {item.detail}
          </span>
          {item.onRetry && (
            <button
              type="button"
              onClick={item.onRetry}
              className="min-h-11 shrink-0 rounded-[12px] border border-dfxGray-500 bg-white px-3 text-sm font-semibold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
            >
              {t('Try again')}
            </button>
          )}
        </div>
      );
    } else if (item.state === 'unavailable') {
      right = (
        <span data-testid="passkey-asset-unavailable" className={`${ROW_VALUE} ${SMALL}`}>
          {item.detail}
        </span>
      );
    } else {
      right = (
        <span role="status" aria-busy="true" className={ROW_VALUE}>
          <span
            className="inline-block h-4 w-16 animate-pulse rounded bg-dfxGray-400/60 align-middle"
            aria-hidden="true"
          />
          <span className="sr-only">{t('Loading assets')}</span>
        </span>
      );
    }
    const address = item.state === 'ready' ? item.address : undefined;
    return {
      key: item.network,
      attrs: { 'data-network': item.network, 'data-state': item.state },
      title: item.title,
      subtitle: item.subtitle,
      icon,
      right,
      details:
        address && onCopyAddress
          ? {
              networks: [],
              addresses: [
                {
                  family: address.family,
                  read: () => ({ label: address.label, address: address.address }),
                  onCopy: onCopyAddress,
                  labelIcon: address.family === 'bitcoin' && icon === AssetIconVariant.BTC ? icon : undefined,
                },
              ],
            }
          : undefined,
      below,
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
  if (networkRows) {
    body = listOf(networkRows.map(networkView));
  } else if (rows && rows.length > 0) {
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
