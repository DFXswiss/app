// The passkey wallet lives under /wallet. Each Receive and Send entry is its own page with its own
// route, so browser back/forward and a reload land on the same page. Further wallet pages (for example
// a transaction detail under /wallet/tx/:txid) join this table and App.tsx the same way.
export type WalletPage = 'home' | 'receive' | 'receive-address' | 'buy' | 'send' | 'send-address' | 'pay' | 'sell';

export type WalletSubpage = Exclude<WalletPage, 'home'>;

export const WALLET_ROOT = '/wallet';

export const WALLET_PATHS: Record<WalletPage, string> = {
  home: WALLET_ROOT,
  receive: `${WALLET_ROOT}/receive`,
  'receive-address': `${WALLET_ROOT}/receive/address`,
  buy: `${WALLET_ROOT}/buy`,
  send: `${WALLET_ROOT}/send`,
  'send-address': `${WALLET_ROOT}/send/address`,
  pay: `${WALLET_ROOT}/pay`,
  sell: `${WALLET_ROOT}/sell`,
};

// Back on a page returns to this one: a choice page for a flow, /wallet for a choice page.
export const WALLET_PARENT: Record<WalletSubpage, WalletPage> = {
  receive: 'home',
  'receive-address': 'receive',
  buy: 'receive',
  send: 'home',
  'send-address': 'send',
  pay: 'send',
  sell: 'send',
};

// The visible heading and the document title of each page (English source, translated on screen).
export const WALLET_TITLES: Record<WalletSubpage, string> = {
  receive: 'Receive',
  'receive-address': 'Receive Bitcoin to my address',
  buy: 'Buy with a bank transfer',
  send: 'Send',
  'send-address': 'Send Bitcoin to an address',
  pay: 'Pay',
  sell: 'Sell to my bank account',
};

// App.tsx declares each of these paths literally: the full-stack route-coverage gate reads it statically.

function trimSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

export function isWalletPath(pathname: string): boolean {
  const path = trimSlash(pathname);
  return path === WALLET_ROOT || path.startsWith(`${WALLET_ROOT}/`);
}

// The page a wallet path shows; a path this table does not know is the wallet home.
export function walletPage(pathname: string): WalletPage {
  const path = trimSlash(pathname);
  const found = (Object.keys(WALLET_PATHS) as WalletPage[]).find((page) => WALLET_PATHS[page] === path);
  return found ?? 'home';
}

// Navigation state: the path of the page that opened this one. Back walks history only when that path
// is the parent, so it can never land on a screen outside the wallet.
export interface WalletNavigationState {
  walletParent?: string;
}

export function openedFromParent(state: unknown, page: WalletSubpage): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    (state as WalletNavigationState).walletParent === WALLET_PATHS[WALLET_PARENT[page]]
  );
}
