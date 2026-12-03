const mockSendPasskeyPayment = jest.fn();
const mockGetBitcoinFees = jest.fn();
const mockUseWalletApi = jest.fn();
let mockActiveWallet: string | undefined = 'Passkey';

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ session: { address: 'bcrt1qlogin0' } }),
  useSell: () => ({ confirmSell: jest.fn() }),
  useSwap: () => ({ confirmSwap: jest.fn() }),
  useWalletApi: (token?: string) => {
    mockUseWalletApi(token);
    return { getBitcoinFees: mockGetBitcoinFees };
  },
}));
jest.mock('../components/home/wallet/passkey-payment', () => ({
  sendPasskeyPayment: (...args: unknown[]) => mockSendPasskeyPayment(...args),
}));
jest.mock('../contexts/app-handling.context', () => ({ useAppHandlingContext: () => ({ canClose: false }) }));
jest.mock('../contexts/balance.context', () => ({ useBalanceContext: () => ({ getBalances: jest.fn() }) }));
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
jest.mock('../hooks/blockchain-balance.hook', () => ({ useBlockchainBalance: () => ({ getAddressBalances: jest.fn() }) }));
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

import { renderHook } from '@testing-library/react';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { useTxHelper } from '../hooks/tx-helper.hook';
import { TranslatedError } from '../util/translated-error';

describe('useTxHelper with the passkey wallet', () => {
  beforeEach(() => {
    mockActiveWallet = 'Passkey';
    setOpenPasskey(undefined);
  });

  it('can send and pays the sell deposit address from the passkey wallet with wallet-api fees', async () => {
    setOpenPasskey({ token: 'wallet-token', credentialId: 'cred', bitcoinNetwork: 'regtest' } as OpenPasskey);
    mockSendPasskeyPayment.mockResolvedValue('txid-1');
    mockGetBitcoinFees.mockResolvedValue({ rates: { fast: 3, normal: 2, slow: 1 } });
    const { result } = renderHook(() => useTxHelper());
    expect(mockUseWalletApi).toHaveBeenLastCalledWith('wallet-token');

    expect(result.current.canSendTransaction()).toBe(true);
    await expect(
      result.current.sendTransaction({
        id: 1,
        routeId: 2,
        amount: 0.001,
        depositAddress: 'bcrt1qdeposit',
        asset: { blockchain: 'BitcoinRegtest' },
      } as never),
    ).resolves.toBe('txid-1');
    expect(mockSendPasskeyPayment).toHaveBeenCalledWith('bcrt1qdeposit', 0.001, expect.any(Function));
    const loadFees = mockSendPasskeyPayment.mock.calls[0][2] as (blockchain: string) => Promise<unknown>;
    await expect(loadFees('BitcoinRegtest')).resolves.toEqual({ rates: { fast: 3, normal: 2, slow: 1 } });
    expect(mockGetBitcoinFees).toHaveBeenCalledWith('BitcoinRegtest');
  });

  it('rejects a swap before the passkey payment path is called', async () => {
    setOpenPasskey({ token: 'wallet-token', credentialId: 'cred', bitcoinNetwork: 'regtest' } as OpenPasskey);
    const { result } = renderHook(() => useTxHelper());

    const payment = result.current.sendTransaction({
      id: 1,
      routeId: 2,
      amount: 0.001,
      depositAddress: 'bcrt1qdeposit',
      sourceAsset: { blockchain: 'BitcoinRegtest' },
    } as never);
    await expect(payment).rejects.toThrow('Swap is not available with the passkey wallet.');
    await expect(payment).rejects.toBeInstanceOf(TranslatedError);
    expect(mockSendPasskeyPayment).not.toHaveBeenCalled();
    expect(mockGetBitcoinFees).not.toHaveBeenCalled();
  });

  it('has no balance source for the passkey wallet', async () => {
    const { result } = renderHook(() => useTxHelper());
    expect(mockUseWalletApi).toHaveBeenLastCalledWith(undefined);
    await expect(result.current.getBalances([], 'bcrt1qlogin0', 'BitcoinRegtest' as never)).resolves.toBeUndefined();
  });
});
