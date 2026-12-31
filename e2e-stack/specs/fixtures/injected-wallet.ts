/**
 * An injected EIP-1193 wallet (window.ethereum) for the full-stack specs. It stands in for the wallet extension, which
 * is an external provider; the frontend, the API and the database stay real.
 */
import type { Page } from '@playwright/test';
import { ethers } from 'ethers';

export type WalletAnswer = { result: unknown } | { error: { code: number; message: string; data?: unknown } };

/**
 * Installs an injected EIP-1193 wallet in the page, which stands in for the wallet extension (an external provider).
 * The test process gives each answer. A rejection is thrown as a plain object, the way injected wallets reject, not
 * as an Error. Returns the methods the page called, in order.
 */
export async function injectWallet(
  page: Page,
  answer: (method: string, params: unknown[]) => WalletAnswer | Promise<WalletAnswer>,
): Promise<string[]> {
  const calls: string[] = [];
  await page.exposeFunction('e2eWalletAnswer', async (method: string, params: unknown[]) => {
    calls.push(method);
    return answer(method, params ?? []);
  });
  await page.addInitScript(() => {
    const answerFor = (window as unknown as { e2eWalletAnswer: (m: string, p: unknown[]) => Promise<WalletAnswer> })
      .e2eWalletAnswer;
    // the listeners the page registered, by event; emitWalletEvent calls them
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    (window as unknown as { e2eWalletListeners: typeof listeners }).e2eWalletListeners = listeners;
    (window as unknown as { ethereum: unknown }).ethereum = {
      isMetaMask: true,
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        const reply = await answerFor(method, params ?? []);
        if ('error' in reply) throw reply.error;
        return reply.result;
      },
      on: (event: string, listener: (...args: unknown[]) => void) => {
        listeners[event] = [...(listeners[event] ?? []), listener];
      },
      removeListener: (event: string, listener: (...args: unknown[]) => void) => {
        listeners[event] = (listeners[event] ?? []).filter((registered) => registered !== listener);
      },
    };
  });
  return calls;
}

export interface AnnouncedWallet {
  uuid: string;
  name: string;
  rdns: string;
  answer: (method: string, params: unknown[]) => WalletAnswer | Promise<WalletAnswer>;
  /**
   * The flags of a second object of the same wallet on `window.ethereum`, as Rabby injects it next to the provider it
   * announces (#2225, test 1); its requests reach the same answers and are recorded as `legacy:<method>`.
   */
  legacyFlags?: Record<string, boolean>;
}

/**
 * Installs injected EIP-1193 wallets that announce themselves by EIP-6963 (`eip6963:announceProvider` on every
 * `eip6963:requestProvider`), in the given order, each with its own provider and answers; `window.ethereum` only for a
 * wallet with `legacyFlags`. They stand in for several wallet extensions of one browser. Returns the methods each
 * wallet was asked, by uuid, in order.
 */
export async function injectAnnouncedWallets(
  page: Page,
  wallets: AnnouncedWallet[],
): Promise<Record<string, string[]>> {
  const calls: Record<string, string[]> = {};
  for (const wallet of wallets) {
    calls[wallet.uuid] = [];
    await page.exposeFunction(`e2eAnnounced_${wallet.uuid}`, async (method: string, params: unknown[]) => {
      calls[wallet.uuid].push(method);
      return wallet.answer(method.replace(/^legacy:/, ''), params ?? []);
    });
  }
  await page.addInitScript(
    (infos: { uuid: string; name: string; rdns: string; legacyFlags?: Record<string, boolean> }[]) => {
      const providerOf = (uuid: string, prefix: string, flags: Record<string, boolean> = {}) => {
        const answerFor = (window as unknown as Record<string, (m: string, p: unknown[]) => Promise<WalletAnswer>>)[
          `e2eAnnounced_${uuid}`
        ];
        return {
          ...flags,
          request: async ({ method, params }: { method: string; params?: unknown[] }) => {
            const reply = await answerFor(`${prefix}${method}`, params ?? []);
            if ('error' in reply) throw reply.error;
            return reply.result;
          },
          on: () => undefined,
          removeListener: () => undefined,
        };
      };
      const providers = infos.map(({ legacyFlags, ...info }) => {
        if (legacyFlags) {
          (window as unknown as { ethereum: unknown }).ethereum = providerOf(info.uuid, 'legacy:', legacyFlags);
        }
        return {
          info: { ...info, icon: 'data:image/svg+xml;base64,PHN2Zy8+' },
          provider: providerOf(info.uuid, ''),
        };
      });
      const announce = () =>
        providers.forEach((detail) =>
          window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze(detail) })),
        );
      window.addEventListener('eip6963:requestProvider', announce);
      announce();
    },
    wallets.map(({ uuid, name, rdns, legacyFlags }) => ({ uuid, name, rdns, legacyFlags })),
  );
  return calls;
}

/** An answer that never comes: the wallet keeps the request open, as a wallet whose window the user did not see. */
export function neverAnswered(): Promise<WalletAnswer> {
  return new Promise(() => undefined);
}

/**
 * Emits an EIP-1193 event of the injected wallet (for example `chainChanged` with the new chain id, after the user
 * switched the network in the wallet): calls every listener the page registered for it with `on`.
 */
export async function emitWalletEvent(page: Page, event: string, ...args: unknown[]): Promise<void> {
  await page.evaluate(
    ({ name, values }) => {
      const listeners = (window as unknown as { e2eWalletListeners: Record<string, ((...a: unknown[]) => void)[]> })
        .e2eWalletListeners;
      for (const listener of listeners[name] ?? []) listener(...values);
    },
    { name: event, values: args },
  );
}

/**
 * The answers of a wallet on Ethereum that holds `wallet`; `requestAccounts`, `sign`, `switchChain`, `addChain`
 * and `sendTransaction` decide the user's choice.
 */
export function walletAnswers(
  wallet: { address: string; privateKey: string },
  choice: {
    connected: () => boolean;
    requestAccounts: () => WalletAnswer;
    sign?: () => WalletAnswer | undefined;
    switchChain?: () => WalletAnswer;
    addChain?: () => WalletAnswer;
    sendTransaction?: () => WalletAnswer;
  },
): (method: string, params: unknown[]) => Promise<WalletAnswer> {
  return async (method, params) => {
    switch (method) {
      case 'eth_accounts':
        return { result: choice.connected() ? [wallet.address] : [] };
      case 'eth_chainId':
        return { result: '0x1' };
      case 'net_version':
        return { result: '1' };
      case 'eth_requestAccounts':
        return choice.requestAccounts();
      case 'wallet_switchEthereumChain':
        return choice.switchChain?.() ?? { result: null };
      case 'wallet_addEthereumChain':
        return choice.addChain?.() ?? { result: null };
      // fee data for a wallet library that asks for it before it hands over a transaction; there is no chain behind it
      case 'eth_gasPrice':
      case 'eth_maxPriorityFeePerGas':
        return { result: '0x3b9aca00' };
      case 'eth_estimateGas':
        return { result: '0x5208' };
      case 'eth_getTransactionCount':
        return { result: '0x0' };
      case 'eth_getBlockByNumber':
        return { result: { number: '0x1', baseFeePerGas: '0x3b9aca00', gasLimit: '0x1c9c380', timestamp: '0x0' } };
      case 'eth_sendTransaction':
        return (
          choice.sendTransaction?.() ?? { error: { code: 4200, message: 'Unsupported method eth_sendTransaction' } }
        );
      case 'personal_sign': {
        const refusal = choice.sign?.();
        if (refusal) return refusal;
        const data = String(params[0]);
        const message = ethers.utils.isHexString(data) ? ethers.utils.arrayify(data) : data;
        return { result: await new ethers.Wallet(wallet.privateKey).signMessage(message) };
      }
      default:
        return { error: { code: 4200, message: `Unsupported method ${method}` } };
    }
  };
}

/** Records the sign-in and client-error POSTs the page sends. */
export function recordAuthAndErrorReports(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() === 'POST' && /\/v1\/(auth|log\/clientError)$/.test(pathname)) sent.push(pathname);
  });
  return sent;
}

/**
 * Records the sign-in and client-error POSTs of a wallet login: those the page sends until the API accepts its sign-in.
 * After the sign-in the app opens /buy, where a new, unverified user gets the KYC notice, which the buy screen reports as
 * a client error (`QuoteError`) a moment later; that report belongs to the buy screen, not to the login, and whether it
 * arrives before an assertion depends only on timing. The browser sends it only after it has read the answer to the
 * sign-in, and Playwright reports the events of a page in order, so it is never recorded here.
 */
export function recordLoginReports(page: Page): string[] {
  const sent: string[] = [];
  let signedIn = false;
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (!signedIn && request.method() === 'POST' && /\/v1\/(auth|log\/clientError)$/.test(pathname))
      sent.push(pathname);
  });
  page.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (response.request().method() === 'POST' && /\/v1\/auth$/.test(pathname) && response.ok()) signedIn = true;
  });
  return sent;
}

// The rejection MetaMask sends when the user closes the connection request: a plain object with code and data.
export const USER_REJECTION = {
  code: 4001,
  message: 'User rejected the request.',
  data: { cause: 'rejectAllApprovals' },
};
