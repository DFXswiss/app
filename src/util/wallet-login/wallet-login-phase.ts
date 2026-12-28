// The phases of a login with an injected browser wallet (MetaMask, Rabby, Coinbase Wallet, Trust Wallet and every other
// EIP-1193 wallet of the browser), in the order a login passes them. Each phase has its own deadline: no phase waits
// for an answer longer than that, and a phase that ends by its deadline ends the attempt with a typed error the screen
// explains.
export enum WalletLoginPhase {
  DISCOVERY = 'discovery',
  PERMISSION = 'permission',
  CHAIN_READ = 'chainRead',
  CHAIN_SWITCH = 'chainSwitch',
  CHAIN_ADD = 'chainAdd',
  LOGOUT = 'logout',
  CHALLENGE = 'challenge',
  SIGNING = 'signing',
  AUTH = 'auth',
  SESSION = 'session',
}

export const WALLET_LOGIN_PHASES = Object.values(WalletLoginPhase);

// The phases that wait for the wallet, where the user has to act in the wallet's own window.
export const WALLET_PHASES: readonly WalletLoginPhase[] = [
  WalletLoginPhase.PERMISSION,
  WalletLoginPhase.CHAIN_READ,
  WalletLoginPhase.CHAIN_SWITCH,
  WalletLoginPhase.CHAIN_ADD,
  WalletLoginPhase.SIGNING,
];

// The phases that wait for the DFX API.
export const API_PHASES: readonly WalletLoginPhase[] = [
  WalletLoginPhase.LOGOUT,
  WalletLoginPhase.CHALLENGE,
  WalletLoginPhase.AUTH,
  WalletLoginPhase.SESSION,
];

export type WalletLoginDeadlines = Readonly<Record<WalletLoginPhase, number>>;

// Milliseconds. A phase the user answers in the wallet (connection, network change, signature) gets two minutes, a read
// of the wallet ten seconds, a request to the DFX API 15 or 20 seconds and the search for wallets five.
export const DEFAULT_WALLET_LOGIN_DEADLINES: WalletLoginDeadlines = {
  [WalletLoginPhase.DISCOVERY]: 5_000,
  [WalletLoginPhase.PERMISSION]: 120_000,
  [WalletLoginPhase.CHAIN_READ]: 10_000,
  [WalletLoginPhase.CHAIN_SWITCH]: 120_000,
  [WalletLoginPhase.CHAIN_ADD]: 120_000,
  [WalletLoginPhase.LOGOUT]: 15_000,
  [WalletLoginPhase.CHALLENGE]: 15_000,
  [WalletLoginPhase.SIGNING]: 120_000,
  [WalletLoginPhase.AUTH]: 20_000,
  [WalletLoginPhase.SESSION]: 20_000,
};

const MIN_DEADLINE = 1_000;
const MAX_DEADLINE = 600_000;

/**
 * The deadlines of this build: the defaults, each replaced by the value of the build setting
 * `REACT_APP_WALLET_LOGIN_DEADLINES` (a JSON object of phase name to milliseconds) where that value is a whole number
 * from one second to ten minutes. Anything else in it is left out, so a wrong setting never removes a deadline.
 */
export function walletLoginDeadlines(setting: string | undefined): WalletLoginDeadlines {
  if (!setting) return DEFAULT_WALLET_LOGIN_DEADLINES;

  let parsed: unknown;
  try {
    parsed = JSON.parse(setting);
  } catch {
    return DEFAULT_WALLET_LOGIN_DEADLINES;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return DEFAULT_WALLET_LOGIN_DEADLINES;

  const deadlines = { ...DEFAULT_WALLET_LOGIN_DEADLINES };
  for (const phase of WALLET_LOGIN_PHASES) {
    const value = (parsed as Record<string, unknown>)[phase];
    if (Number.isInteger(value) && (value as number) >= MIN_DEADLINE && (value as number) <= MAX_DEADLINE) {
      deadlines[phase] = value as number;
    }
  }
  return deadlines;
}
