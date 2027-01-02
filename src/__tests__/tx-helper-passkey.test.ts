const mockSendPasskeyPayment = jest.fn();
const mockPasskeyResubmit = jest.fn();
const mockGetBitcoinFees = jest.fn();
const mockUseWalletApi = jest.fn();
const mockLoadPasskeySpendable = jest.fn();
const mockGetParamBalances = jest.fn();
let mockActiveWallet: string | undefined = 'Passkey';
let mockSession: { address?: string } | undefined;

jest.mock('@dfx.swiss/react', () => ({
  AssetType: { COIN: 'Coin', TOKEN: 'Token' },
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  useAuthContext: () => ({ session: mockSession }),
  useSessionContext: () => ({ isLoggedIn: true, logout: jest.fn() }),
  useSell: () => ({ confirmSell: jest.fn() }),
  useSwap: () => ({ confirmSwap: jest.fn() }),
  useWalletApi: (token?: string) => {
    mockUseWalletApi(token);
    return { getBitcoinFees: mockGetBitcoinFees };
  },
}));
// passkey-dfx-account is used for real (its dfxLoginAddress is the check under test); only the SDK
// classes it imports for the login are replaced.
jest.mock('@dfx.swiss/wallet', () => ({
  LoginAutoSigner: jest.fn(),
  LoginMessageMismatchError: class extends Error {},
}));
jest.mock('../components/home/wallet/passkey-host', () => ({ walletEnvForHost: jest.fn() }));
jest.mock('../components/home/wallet/passkey-payment', () => ({
  PASSKEY_LOCKED: 'Open your DFX Web Wallet first.',
  PASSKEY_PAYMENT_IN_FLIGHT: 'Another payment from this wallet is still being sent.',
  sendPasskeyPayment: (...args: unknown[]) => mockSendPasskeyPayment(...args),
  passkeyResubmit: (...args: unknown[]) => mockPasskeyResubmit(...args),
}));
jest.mock('../contexts/app-handling.context', () => ({ useAppHandlingContext: () => ({ canClose: false }) }));
jest.mock('../components/home/wallet/passkey-spendable', () => ({
  loadPasskeySpendable: () => mockLoadPasskeySpendable(),
}));
jest.mock('../contexts/balance.context', () => ({ useBalanceContext: () => ({ getBalances: mockGetParamBalances }) }));
jest.mock('../contexts/wallet.context', () => ({
  WalletType: {
    META_MASK: 'MetaMask',
    WALLET_CONNECT: 'WalletConnect',
    PHANTOM_SOL: 'PhantomSol',
    TRUST_SOL: 'TrustSol',
    TRUST_TRX: 'TrustTrx',
    TRONLINK_TRX: 'TronLinkTrx',
    LEDGER_ETH: 'LedgerEth',
    TREZOR_ETH: 'TrezorEth',
    BITBOX_ETH: 'BitBoxEth',
    CLI_ETH: 'CliEth',
    CLI_SOL: 'CliSol',
    CLI_TRX: 'CliTrx',
    PASSKEY: 'Passkey',
  },
  useWalletContext: () => ({ activeWallet: mockActiveWallet }),
}));
jest.mock('../hooks/blockchain-balance.hook', () => ({
  useBlockchainBalance: () => ({ getAddressBalances: jest.fn() }),
}));
jest.mock('../hooks/wallets/metamask.hook', () => ({
  useMetaMask: () => ({
    createTransaction: jest.fn(),
    requestChangeToBlockchain: jest.fn(),
    sendCallsWithPaymaster: jest.fn(),
    signEip7702Authorization: jest.fn(),
  }),
}));
jest.mock('../hooks/wallets/phantom.hook', () => ({ usePhantom: () => ({ createTransaction: jest.fn() }) }));
jest.mock('../hooks/wallets/tronlink-trx.hook', () => ({ useTronLinkTrx: () => ({ createTransaction: jest.fn() }) }));
jest.mock('../hooks/wallets/trust-sol.hook', () => ({ useTrustSol: () => ({ createTransaction: jest.fn() }) }));
jest.mock('../hooks/wallets/trust-trx.hook', () => ({ useTrustTrx: () => ({ createTransaction: jest.fn() }) }));
jest.mock('../hooks/wallets/wallet-connect.hook', () => ({
  useWalletConnect: () => ({ createTransaction: jest.fn(), requestChangeToBlockchain: jest.fn() }),
}));

import { act, renderHook } from '@testing-library/react';
import { DFX_SESSION_MISMATCH } from '../components/home/wallet/passkey-dfx-account';
import { getDeskSend, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { useTxHelper } from '../hooks/tx-helper.hook';
import { TranslatedError } from '../util/translated-error';

// KeyRing double: receive chain 0, index 0 is the wallet's DFX login address.
const keys = {
  bitcoinAddress: (chain: number, index: number) => ({ address: `bcrt1qlogin${chain}-${index}` }),
} as unknown as NonNullable<OpenPasskey['keys']>;
const LOGIN_ADDRESS = 'bcrt1qlogin0-0';
const wallet = { token: 'wallet-token', credentialId: 'cred', keys, bitcoinNetwork: 'regtest' } as OpenPasskey;

const sell = {
  id: 1,
  routeId: 2,
  amount: 0.001,
  depositAddress: 'bcrt1qdeposit',
  asset: { blockchain: 'BitcoinRegtest' },
} as never;

describe('useTxHelper with the passkey wallet', () => {
  beforeEach(() => {
    mockActiveWallet = 'Passkey';
    mockSession = { address: LOGIN_ADDRESS };
    setOpenPasskey(undefined);
  });

  it('can send and pays the sell deposit address from the passkey wallet with wallet-api fees', async () => {
    setOpenPasskey(wallet);
    mockSendPasskeyPayment.mockResolvedValue('txid-1');
    mockGetBitcoinFees.mockResolvedValue({ rates: { fast: 3, normal: 2, slow: 1 } });
    const { result } = renderHook(() => useTxHelper());
    expect(mockUseWalletApi).toHaveBeenLastCalledWith('wallet-token');

    expect(result.current.canSendTransaction()).toBe(true);
    // The same open wallet with its own DFX session pays no swap.
    expect(result.current.canSendTransaction('swap')).toBe(false);
    await expect(result.current.sendTransaction(sell)).resolves.toBe('txid-1');
    // An order without a currency names no sale: the payment goes as before.
    expect(mockSendPasskeyPayment).toHaveBeenCalledWith('bcrt1qdeposit', 0.001, expect.any(Function), undefined);
    const loadFees = mockSendPasskeyPayment.mock.calls[0][2] as (blockchain: string) => Promise<unknown>;
    await expect(loadFees('BitcoinRegtest')).resolves.toEqual({ rates: { fast: 3, normal: 2, slow: 1 } });
    expect(mockGetBitcoinFees).toHaveBeenCalledWith('BitcoinRegtest');
  });

  // The production case of 15 December 2026: the Sell page names the sale it pays, so wallet-api shows the payment as a
  // sale from the first second: the payout currency, the quoted proceeds in cents, the IBAN masked on this device.
  it('names the sale of the order when it pays it from the passkey wallet', async () => {
    setOpenPasskey(wallet);
    mockSendPasskeyPayment.mockResolvedValue('txid-2');
    const { result } = renderHook(() => useTxHelper());
    const order = {
      ...(sell as object),
      amount: 0.00026,
      currency: { name: 'EUR' },
      estimatedAmount: 10.5312,
      beneficiary: { iban: 'CH93 0076 2011 6238 5295 7', name: 'Holder' },
    } as never;
    await expect(result.current.sendTransaction(order)).resolves.toBe('txid-2');
    expect(mockSendPasskeyPayment).toHaveBeenCalledWith('bcrt1qdeposit', 0.00026, expect.any(Function), {
      currency: 'EUR',
      amount: '10.53',
      payoutAccount: 'CH…2957',
    });
    // The full IBAN never leaves the device.
    expect(JSON.stringify(mockSendPasskeyPayment.mock.calls)).not.toContain('0076');
  });

  it('hands the review of a sale page to the payment', async () => {
    setOpenPasskey(wallet);
    mockSendPasskeyPayment.mockResolvedValue('txid-3');
    const { result } = renderHook(() => useTxHelper());
    const options = { onSigning: jest.fn() };
    await expect(result.current.sendTransaction(sell, options)).resolves.toBe('txid-3');
    expect(mockSendPasskeyPayment.mock.calls[0][7]).toBe(options);
  });

  it('never pays an order of an EVM asset in Bitcoin', async () => {
    setOpenPasskey(wallet);
    const { result } = renderHook(() => useTxHelper());
    const order = { ...(sell as object), asset: { blockchain: 'Ethereum' } } as never;
    await expect(result.current.sendTransaction(order)).rejects.toThrow('An EVM order cannot be paid in Bitcoin.');
    expect(mockSendPasskeyPayment).not.toHaveBeenCalled();
  });

  it('rejects a swap before the passkey payment path is called', async () => {
    setOpenPasskey(wallet);
    const { result } = renderHook(() => useTxHelper());

    const payment = result.current.sendTransaction({
      id: 1,
      routeId: 2,
      amount: 0.001,
      depositAddress: 'bcrt1qdeposit',
      sourceAsset: { blockchain: 'BitcoinRegtest' },
    } as never);
    await expect(payment).rejects.toThrow('The DFX Web Wallet cannot pay this swap.');
    await expect(payment).rejects.toBeInstanceOf(TranslatedError);
    expect(mockSendPasskeyPayment).not.toHaveBeenCalled();
    expect(mockGetBitcoinFees).not.toHaveBeenCalled();
  });

  it('signs nothing when the DFX session belongs to another address than the open wallet', async () => {
    // A session (and type=Passkey) set through the URL: the sell was created for someone else's account.
    setOpenPasskey(wallet);
    mockSession = { address: 'bc1qsomeoneelse' };
    const { result } = renderHook(() => useTxHelper());

    await expect(result.current.sendTransaction(sell)).rejects.toThrow(DFX_SESSION_MISMATCH);
    // Another index of the same wallet is not its DFX login address either.
    mockSession = { address: 'bcrt1qlogin0-1' };
    const { result: other } = renderHook(() => useTxHelper());
    await expect(other.current.sendTransaction(sell)).rejects.toThrow(DFX_SESSION_MISMATCH);

    expect(mockSendPasskeyPayment).not.toHaveBeenCalled();
    expect(mockGetBitcoinFees).not.toHaveBeenCalled();
  });

  it('signs nothing without a DFX session address', async () => {
    setOpenPasskey(wallet);
    for (const session of [undefined, {}]) {
      mockSession = session;
      const { result } = renderHook(() => useTxHelper());
      await expect(result.current.sendTransaction(sell)).rejects.toThrow(DFX_SESSION_MISMATCH);
    }
    expect(mockSendPasskeyPayment).not.toHaveBeenCalled();
  });

  it('signs nothing while the passkey wallet is locked', async () => {
    const { result } = renderHook(() => useTxHelper());
    await expect(result.current.sendTransaction(sell)).rejects.toThrow('Open your DFX Web Wallet first.');
    act(() => setOpenPasskey({ ...wallet, keys: undefined }));
    const { result: withoutKeys } = renderHook(() => useTxHelper());
    await expect(withoutKeys.current.sendTransaction(sell)).rejects.toThrow('Open your DFX Web Wallet first.');
    expect(mockSendPasskeyPayment).not.toHaveBeenCalled();
  });

  it('submits a kept sell payment again while it holds the payment slot, and frees it after', async () => {
    setOpenPasskey(wallet);
    const failure = { code: 'submit-unknown' };
    let finish: (value: { txid: string }) => void = () => undefined;
    mockPasskeyResubmit.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const { result } = renderHook(() => useTxHelper());
    const resubmit = result.current.resubmitTransaction(failure);
    await act(async () => undefined);
    expect(mockPasskeyResubmit).toHaveBeenCalledWith(failure);
    expect(getDeskSend()).toMatchObject({ kind: 'sell', session: wallet });
    // A second resubmit while the first holds the slot is refused before it reaches BitcoinSend.
    await expect(result.current.resubmitTransaction(failure)).rejects.toThrow(
      'Another payment from this wallet is still being sent.',
    );
    expect(mockPasskeyResubmit).toHaveBeenCalledTimes(1);
    finish({ txid: 'kept-txid' });
    await expect(resubmit).resolves.toBe('kept-txid');
    expect(getDeskSend()).toBeUndefined();
  });

  it('frees the slot after a failed resubmit and needs an open wallet', async () => {
    const { result } = renderHook(() => useTxHelper());
    await expect(result.current.resubmitTransaction({})).rejects.toThrow('Open your DFX Web Wallet first.');
    act(() => setOpenPasskey(wallet));
    const refused = { code: 'submit-refused' };
    mockPasskeyResubmit.mockRejectedValue(refused);
    const { result: open } = renderHook(() => useTxHelper());
    await expect(open.current.resubmitTransaction(refused)).rejects.toBe(refused);
    expect(getDeskSend()).toBeUndefined();
  });

  describe('the balance of the passkey wallet', () => {
    const btc = { id: 1, name: 'BTC', blockchain: 'BitcoinRegtest', type: 'Coin' };
    const btcMainnet = { id: 2, name: 'BTC', blockchain: 'Bitcoin', type: 'Coin' };
    const token = { id: 3, name: 'XYZ', blockchain: 'BitcoinRegtest', type: 'Token' };
    const assets = [btc, btcMainnet, token] as never[];

    it('is what the wallet can spend, on its own coin, also without an address (the sell form names none)', async () => {
      setOpenPasskey(wallet);
      mockLoadPasskeySpendable.mockResolvedValue({ blockchain: 'BitcoinRegtest', sats: 38181 });
      const { result } = renderHook(() => useTxHelper());
      for (const [address, blockchain] of [
        [undefined, undefined],
        ['bcrt1qlogin0', 'BitcoinRegtest'],
      ]) {
        await expect(result.current.getBalances(assets, address as never, blockchain as never)).resolves.toEqual([
          { asset: btc, amount: 0.00038181 },
        ]);
      }
      // The DFX session's stored balances are not the wallet's.
      expect(mockGetParamBalances).not.toHaveBeenCalled();
    });

    it("is unknown, not 0, for the assets of another chain (the app's /sell on another chain)", async () => {
      setOpenPasskey(wallet);
      mockLoadPasskeySpendable.mockResolvedValue({ blockchain: 'BitcoinRegtest', sats: 38181 });
      const { result } = renderHook(() => useTxHelper());
      await expect(
        result.current.getBalances([btcMainnet, token] as never[], undefined as never),
      ).resolves.toBeUndefined();
      expect(mockGetParamBalances).not.toHaveBeenCalled();
    });

    it('is unknown while the wallet gives none (locked, or no account answer)', async () => {
      mockLoadPasskeySpendable.mockResolvedValue(undefined);
      const { result } = renderHook(() => useTxHelper());
      expect(mockUseWalletApi).toHaveBeenLastCalledWith(undefined);
      await expect(result.current.getBalances(assets, undefined as never, undefined)).resolves.toBeUndefined();
      expect(mockGetParamBalances).not.toHaveBeenCalled();
    });
  });
});
