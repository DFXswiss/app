import { InjectedProvider } from '../../hooks/wallets/injected-rpc';

// The injected EVM wallets of this browser. A wallet extension announces itself by EIP-6963 (`eip6963:announceProvider`
// after `eip6963:requestProvider`) with its own provider object, so with several extensions each one is reached
// directly instead of through whichever of them won `window.ethereum`. A wallet that does not announce itself is found
// the legacy way: each entry of `window.ethereum.providers`, else `window.ethereum` itself.

export interface Eip1193Provider extends InjectedProvider {
  request: (args: { method: string; params?: unknown[] | object }) => Promise<any>;
  on?: (event: string, listener: (...args: any[]) => void) => void;
  removeListener?: (event: string, listener: (...args: any[]) => void) => void;
  [flag: string]: unknown;
}

export enum WalletFamily {
  METAMASK = 'metamask',
  RABBY = 'rabby',
  COINBASE = 'coinbase',
  TRUST = 'trust',
  BRAVE = 'brave',
  OKX = 'okx',
  PHANTOM = 'phantom',
  OTHER = 'other',
}

export enum WalletSource {
  EIP6963 = 'eip6963',
  LEGACY = 'legacy',
}

export interface InjectedWallet {
  // the provider's EIP-6963 uuid, or `legacy-<n>`: names the wallet within this page only
  key: string;
  // the name the wallet gives itself (or the name of its family), shown to the user
  name: string;
  // a data: URI image the wallet gives itself
  icon?: string;
  // the wallet's reverse DNS id (io.metamask, io.rabby, ...)
  rdns?: string;
  family: WalletFamily;
  source: WalletSource;
  provider: Eip1193Provider;
}

const FAMILY_NAMES: Record<WalletFamily, string> = {
  [WalletFamily.METAMASK]: 'MetaMask',
  [WalletFamily.RABBY]: 'Rabby',
  [WalletFamily.COINBASE]: 'Coinbase Wallet',
  [WalletFamily.TRUST]: 'Trust Wallet',
  [WalletFamily.BRAVE]: 'Brave Wallet',
  [WalletFamily.OKX]: 'OKX Wallet',
  [WalletFamily.PHANTOM]: 'Phantom',
  [WalletFamily.OTHER]: 'Browser wallet',
};

const RDNS_FAMILIES: [RegExp, WalletFamily][] = [
  [/^io\.metamask(\.|$)/, WalletFamily.METAMASK],
  [/^io\.rabby(\.|$)/, WalletFamily.RABBY],
  [/^com\.coinbase\./, WalletFamily.COINBASE],
  [/^com\.trustwallet\./, WalletFamily.TRUST],
  [/^com\.brave\./, WalletFamily.BRAVE],
  [/^com\.okex\./, WalletFamily.OKX],
  [/^app\.phantom(\.|$)/, WalletFamily.PHANTOM],
];

/**
 * The family of a wallet: from its EIP-6963 rdns, else from the flags its provider sets. Several wallets set
 * `isMetaMask` to look like MetaMask, so that flag counts only when no more specific one is set.
 */
export function walletFamily(rdns: string | undefined, provider: Eip1193Provider | undefined): WalletFamily {
  const byRdns = rdns && RDNS_FAMILIES.find(([pattern]) => pattern.test(rdns));
  if (byRdns) return byRdns[1];
  if (rdns || !provider) return WalletFamily.OTHER;

  if (provider.isRabby) return WalletFamily.RABBY;
  if (provider.isCoinbaseWallet) return WalletFamily.COINBASE;
  if (provider.isTrust || provider.isTrustWallet) return WalletFamily.TRUST;
  if (provider.isBraveWallet) return WalletFamily.BRAVE;
  if (provider.isOkxWallet || provider.isOKExWallet) return WalletFamily.OKX;
  if (provider.isPhantom) return WalletFamily.PHANTOM;
  if (provider.isMetaMask) return WalletFamily.METAMASK;
  return WalletFamily.OTHER;
}

export function familyName(family: WalletFamily): string {
  return FAMILY_NAMES[family];
}

function isProvider(value: unknown): value is Eip1193Provider {
  return typeof value === 'object' && value !== null && typeof (value as Eip1193Provider).request === 'function';
}

// A name the wallet chose is shown as text: control characters out, at most 40 characters.
function cleanName(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const text = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return text ? text.slice(0, 40) : undefined;
}

// EIP-6963 gives the icon as a data URI; any other URL would load from elsewhere and is left out.
function cleanIcon(icon: unknown): string | undefined {
  return typeof icon === 'string' && /^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i.test(icon) ? icon : undefined;
}

interface AnnounceDetail {
  info?: { uuid?: unknown; name?: unknown; icon?: unknown; rdns?: unknown };
  provider?: unknown;
}

function announced(detail: AnnounceDetail | undefined): InjectedWallet | undefined {
  const provider = detail?.provider;
  const info = detail?.info;
  if (!isProvider(provider) || typeof info?.uuid !== 'string' || !info.uuid) return undefined;

  const rdns = typeof info.rdns === 'string' && info.rdns ? info.rdns.slice(0, 100) : undefined;
  const family = walletFamily(rdns, provider);
  return {
    key: info.uuid.slice(0, 100),
    name: cleanName(info.name) ?? familyName(family),
    icon: cleanIcon(info.icon),
    rdns,
    family,
    source: WalletSource.EIP6963,
    provider,
  };
}

/**
 * Whether a legacy provider is a second way into a wallet that announced itself. The same object is always the same
 * wallet (MetaMask announces `window.ethereum` itself). Another object is the same wallet when its flags name the same
 * vendor family as the announcement's rdns: Rabby announces one provider and puts another object with its flags on
 * `window.ethereum` (#2225, test 1). `isMetaMask` alone proves nothing, because other wallets set it to look like
 * MetaMask, and a wallet of no known family is never merged: two different wallets always stay two entries.
 */
function isAnnouncedWallet(provider: Eip1193Provider, announcedWallets: InjectedWallet[]): boolean {
  if (announcedWallets.some((w) => w.provider === provider)) return true;

  const family = walletFamily(undefined, provider);
  if (family === WalletFamily.OTHER || family === WalletFamily.METAMASK) return false;
  return announcedWallets.some((w) => w.family === family);
}

function legacyProviders(win: Window): Eip1193Provider[] {
  const ethereum = (win as unknown as { ethereum?: unknown }).ethereum;
  if (!isProvider(ethereum)) return [];

  const listed = Array.isArray(ethereum.providers) ? (ethereum.providers as unknown[]).filter(isProvider) : [];
  return listed.length ? listed : [ethereum];
}

export interface DiscoveryOptions {
  win?: Window;
  // how long to wait for announcements once one wallet is known (EIP-6963 wallets answer the request at once)
  settleMs?: number;
  // how long to wait at most while no wallet is known (an extension that injects late)
  waitMs: number;
  signal?: AbortSignal;
}

/**
 * The injected wallets of this browser, each provider once: the announced ones first in the order they announced
 * themselves, then the legacy ones no announcement named. Resolves after `settleMs` when a wallet is known by then, else
 * after `waitMs` with whatever is known (possibly none), and at once with what is known when `signal` aborts.
 */
export function discoverInjectedWallets({
  win = window,
  settleMs = 400,
  waitMs,
  signal,
}: DiscoveryOptions): Promise<InjectedWallet[]> {
  return new Promise((resolve) => {
    const found: InjectedWallet[] = [];

    const onAnnounce = (event: Event) => {
      const wallet = announced((event as CustomEvent<AnnounceDetail>).detail);
      if (wallet && !found.some((w) => w.provider === wallet.provider || w.key === wallet.key)) found.push(wallet);
    };

    const all = (): InjectedWallet[] => {
      const legacy = legacyProviders(win)
        .filter((provider) => !isAnnouncedWallet(provider, found))
        .map((provider, i): InjectedWallet => {
          const family = walletFamily(undefined, provider);
          return { key: `legacy-${i}`, name: familyName(family), family, source: WalletSource.LEGACY, provider };
        });
      return [...found, ...legacy];
    };

    // runs once: each way here (settle, wait, abort) removes the other two first
    const finish = () => {
      clearTimeout(settleTimer);
      clearTimeout(waitTimer);
      win.removeEventListener('eip6963:announceProvider', onAnnounce);
      signal?.removeEventListener('abort', finish);
      resolve(all());
    };

    win.addEventListener('eip6963:announceProvider', onAnnounce);
    signal?.addEventListener('abort', finish);
    win.dispatchEvent(new Event('eip6963:requestProvider'));

    const settleTimer = setTimeout(() => {
      if (all().length) finish();
    }, settleMs);
    const waitTimer = setTimeout(finish, Math.max(waitMs, settleMs));

    if (signal?.aborted) finish();
  });
}
