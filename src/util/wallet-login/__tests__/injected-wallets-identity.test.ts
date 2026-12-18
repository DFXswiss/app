// Controls of the wallet discovery for the wallet login regression suite of #2225 (docs/wallet-login-regression.md):
// the cases that hold today and must keep holding when the duplicate Rabby entry is fixed. The Rabby case itself (one
// wallet whose announced provider is another object than window.ethereum) is a strict case of the browser suite.
import { WalletSource, discoverInjectedWallets } from '../injected-wallets';

const win = window as unknown as { ethereum?: unknown };
const undo: (() => void)[] = [];

function provider(flags: Record<string, boolean> = {}) {
  return { request: jest.fn(), ...flags };
}

function announce(details: { info: { uuid: string; name: string; rdns: string }; provider: unknown }[]): void {
  const onRequest = () =>
    details.forEach((detail) => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail })));
  window.addEventListener('eip6963:requestProvider', onRequest);
  undo.push(() => window.removeEventListener('eip6963:requestProvider', onRequest));
}

async function discovered(): Promise<[string, WalletSource][]> {
  const wallets = await discoverInjectedWallets({ waitMs: 1_000 });
  return wallets.map((w) => [w.name, w.source]);
}

afterEach(() => {
  undo.splice(0).forEach((u) => u());
  delete win.ethereum;
});

describe('discovery controls of #2225', () => {
  it('lists a wallet once when its announced provider is window.ethereum itself (MetaMask)', async () => {
    const metaMask = provider({ isMetaMask: true });
    win.ethereum = metaMask;
    announce([{ info: { uuid: 'm', name: 'MetaMask', rdns: 'io.metamask' }, provider: metaMask }]);

    expect(await discovered()).toEqual([['MetaMask', WalletSource.EIP6963]]);
  });

  it('keeps two announced wallets with the same flags apart', async () => {
    announce([
      { info: { uuid: 'one', name: 'Wallet One', rdns: 'com.example.one' }, provider: provider({ isMetaMask: true }) },
      { info: { uuid: 'two', name: 'Wallet Two', rdns: 'com.example.two' }, provider: provider({ isMetaMask: true }) },
    ]);

    expect(await discovered()).toEqual([
      ['Wallet One', WalletSource.EIP6963],
      ['Wallet Two', WalletSource.EIP6963],
    ]);
  });

  it('keeps a legacy-only wallet next to an announced one', async () => {
    win.ethereum = provider({ isTrust: true });
    announce([{ info: { uuid: 'r', name: 'Rabby Wallet', rdns: 'io.rabby' }, provider: provider({ isRabby: true }) }]);

    expect(await discovered()).toEqual([
      ['Rabby Wallet', WalletSource.EIP6963],
      ['Trust Wallet', WalletSource.LEGACY],
    ]);
  });

  it('lists an announced wallet of window.ethereum.providers once, and the unannounced one next to it', async () => {
    const metaMask = provider({ isMetaMask: true });
    const coinbase = provider({ isCoinbaseWallet: true });
    win.ethereum = { ...provider(), providers: [metaMask, coinbase] };
    announce([{ info: { uuid: 'm', name: 'MetaMask', rdns: 'io.metamask' }, provider: metaMask }]);

    expect(await discovered()).toEqual([
      ['MetaMask', WalletSource.EIP6963],
      ['Coinbase Wallet', WalletSource.LEGACY],
    ]);
  });
});
