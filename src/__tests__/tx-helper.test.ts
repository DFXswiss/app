// Every branch of useTxHelper outside the passkey payment (that one lives in tx-helper-passkey.test.ts):
// balance source per wallet, the MetaMask gasless (EIP-7702, EIP-5792) and plain paths, the browser-wallet
// paths, the missing-address guards, and canSendTransaction. Alby is gone: a stored 'Alby' session falls
// through to "not supported" and cannot send from the app.
const mockGetParamBalances = jest.fn();
const mockGetAddressBalances = jest.fn();
const mockConfirmSell = jest.fn();
const mockConfirmSwap = jest.fn();
const mockMetaMaskCreate = jest.fn();
const mockMetaMaskChange = jest.fn();
const mockSendCallsWithPaymaster = jest.fn();
const mockSignEip7702 = jest.fn();
const mockWalletConnectCreate = jest.fn();
const mockWalletConnectChange = jest.fn();
const mockPhantomCreate = jest.fn();
const mockTrustSolCreate = jest.fn();
const mockTrustTrxCreate = jest.fn();
const mockTronLinkCreate = jest.fn();

const mockState: { activeWallet?: string; session?: { address?: string }; canClose: boolean } = {
  activeWallet: undefined,
  session: { address: '0xuser' },
  canClose: false,
};

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ session: mockState.session }),
  useSell: () => ({ confirmSell: mockConfirmSell }),
  useSwap: () => ({ confirmSwap: mockConfirmSwap }),
  useWalletApi: () => ({ getBitcoinFees: jest.fn() }),
}));
jest.mock('../components/home/wallet/passkey-payment', () => ({ sendPasskeyPayment: jest.fn() }));
jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ canClose: mockState.canClose }),
}));
jest.mock('../contexts/balance.context', () => ({
  useBalanceContext: () => ({ getBalances: mockGetParamBalances }),
}));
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
  useWalletContext: () => ({ activeWallet: mockState.activeWallet }),
}));
jest.mock('../hooks/blockchain-balance.hook', () => ({
  useBlockchainBalance: () => ({ getAddressBalances: mockGetAddressBalances }),
}));
jest.mock('../hooks/wallets/metamask.hook', () => ({
  useMetaMask: () => ({
    createTransaction: mockMetaMaskCreate,
    requestChangeToBlockchain: mockMetaMaskChange,
    sendCallsWithPaymaster: mockSendCallsWithPaymaster,
    signEip7702Authorization: mockSignEip7702,
  }),
}));
jest.mock('../hooks/wallets/phantom.hook', () => ({ usePhantom: () => ({ createTransaction: mockPhantomCreate }) }));
jest.mock('../hooks/wallets/tronlink-trx.hook', () => ({
  useTronLinkTrx: () => ({ createTransaction: mockTronLinkCreate }),
}));
jest.mock('../hooks/wallets/trust-sol.hook', () => ({ useTrustSol: () => ({ createTransaction: mockTrustSolCreate }) }));
jest.mock('../hooks/wallets/trust-trx.hook', () => ({ useTrustTrx: () => ({ createTransaction: mockTrustTrxCreate }) }));
jest.mock('../hooks/wallets/wallet-connect.hook', () => ({
  useWalletConnect: () => ({
    createTransaction: mockWalletConnectCreate,
    requestChangeToBlockchain: mockWalletConnectChange,
  }),
}));

import { renderHook } from '@testing-library/react';
import BigNumber from 'bignumber.js';
import { useTxHelper } from '../hooks/tx-helper.hook';
import { TranslatedError } from '../util/translated-error';

const asset = { id: 1, name: 'ETH', blockchain: 'Ethereum' };
const sell = { id: 7, amount: 1.5, depositAddress: '0xdeposit', asset } as never;
const swap = { id: 8, amount: 2, depositAddress: '0xswapdeposit', sourceAsset: asset } as never;

function helper() {
  return renderHook(() => useTxHelper()).result.current;
}

describe('useTxHelper', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockState.activeWallet = undefined;
    mockState.session = { address: '0xuser' };
    mockState.canClose = false;
  });

  describe('getBalances', () => {
    it('reads the parameter balances without a wallet, an address or a blockchain', async () => {
      mockGetParamBalances.mockReturnValue(['param']);

      await expect(helper().getBalances([], '0xuser', 'Ethereum' as never)).resolves.toEqual(['param']);

      mockState.activeWallet = 'MetaMask';
      await expect(helper().getBalances([], undefined as never, 'Ethereum' as never)).resolves.toEqual(['param']);
      await expect(helper().getBalances([], '0xuser')).resolves.toEqual(['param']);
      expect(mockGetAddressBalances).not.toHaveBeenCalled();
    });

    it('reads the address balances for a supported wallet and hides a failed read', async () => {
      mockState.activeWallet = 'MetaMask';
      mockGetAddressBalances.mockResolvedValueOnce(['chain']);
      await expect(helper().getBalances([], '0xuser', 'Ethereum' as never)).resolves.toEqual(['chain']);
      expect(mockGetAddressBalances).toHaveBeenCalledWith([], '0xuser', 'Ethereum');

      mockGetAddressBalances.mockRejectedValueOnce(new Error('rpc down'));
      await expect(helper().getBalances([], '0xuser', 'Ethereum' as never)).resolves.toBeUndefined();
    });

    it('has no balance source for an unsupported wallet, including a stored Alby session', async () => {
      for (const wallet of ['LedgerBtc', 'Alby']) {
        mockState.activeWallet = wallet;
        await expect(helper().getBalances([], 'bc1q', 'Bitcoin' as never)).resolves.toBeUndefined();
      }
      expect(mockGetAddressBalances).not.toHaveBeenCalled();
      expect(mockGetParamBalances).not.toHaveBeenCalled();
    });
  });

  describe('sendTransaction', () => {
    it('rejects without a connected wallet', async () => {
      await expect(helper().sendTransaction(sell)).rejects.toThrow('No wallet connected');
    });

    it('rejects a wallet the app cannot pay from, including a stored Alby session', async () => {
      for (const wallet of ['LedgerBtc', 'Alby']) {
        mockState.activeWallet = wallet;
        await expect(helper().sendTransaction(sell)).rejects.toThrow('Not supported yet');
      }
    });

    it('rejects every address-bound wallet without a session address', async () => {
      mockState.session = undefined;
      for (const wallet of ['MetaMask', 'WalletConnect', 'PhantomSol', 'TrustSol', 'TrustTrx', 'TronLinkTrx']) {
        mockState.activeWallet = wallet;
        await expect(helper().sendTransaction(sell)).rejects.toThrow('Address is not defined');
      }
      mockState.session = {};
      mockState.activeWallet = 'MetaMask';
      await expect(helper().sendTransaction(sell)).rejects.toThrow('Address is not defined');
      expect(mockMetaMaskChange).not.toHaveBeenCalled();
    });

    it('sends a plain MetaMask transaction for a sell and a swap', async () => {
      mockState.activeWallet = 'MetaMask';
      mockMetaMaskCreate.mockResolvedValue('0xtx');

      await expect(helper().sendTransaction(sell)).resolves.toBe('0xtx');
      expect(mockMetaMaskChange).toHaveBeenCalledWith('Ethereum');
      expect(mockMetaMaskCreate).toHaveBeenCalledWith(new BigNumber(1.5), asset, '0xuser', '0xdeposit');

      await expect(
        helper().sendTransaction({ ...(swap as object), gaslessAvailable: true, depositTx: {} } as never),
      ).resolves.toBe('0xtx');
      expect(mockMetaMaskCreate).toHaveBeenLastCalledWith(new BigNumber(2), asset, '0xuser', '0xswapdeposit');
      expect(mockSignEip7702).not.toHaveBeenCalled();
      expect(mockSendCallsWithPaymaster).not.toHaveBeenCalled();
    });

    it('confirms an EIP-7702 gasless sell and swap and fails without a confirmed id', async () => {
      mockState.activeWallet = 'MetaMask';
      mockSignEip7702.mockResolvedValue('signed-auth');
      const authorization = { chainId: 1 };
      const gaslessSell = { ...(sell as object), gaslessAvailable: true, eip7702Authorization: authorization } as never;
      const gaslessSwap = { ...(swap as object), gaslessAvailable: true, eip7702Authorization: authorization } as never;

      mockConfirmSell.mockResolvedValueOnce({ id: 11 });
      await expect(helper().sendTransaction(gaslessSell)).resolves.toBe('11');
      expect(mockSignEip7702).toHaveBeenCalledWith(authorization);
      expect(mockConfirmSell).toHaveBeenCalledWith(7, { authorization: 'signed-auth' });

      mockConfirmSell.mockResolvedValueOnce(undefined);
      await expect(helper().sendTransaction(gaslessSell)).rejects.toThrow(TranslatedError);

      mockConfirmSwap.mockResolvedValueOnce({ id: 12 });
      await expect(helper().sendTransaction(gaslessSwap)).resolves.toBe('12');
      expect(mockConfirmSwap).toHaveBeenCalledWith(8, { authorization: 'signed-auth' });

      mockConfirmSwap.mockResolvedValueOnce({});
      await expect(helper().sendTransaction(gaslessSwap)).rejects.toThrow('Failed to execute gasless swap transaction');
      expect(mockMetaMaskCreate).not.toHaveBeenCalled();
    });

    it('confirms an EIP-5792 paymaster sell and swap and fails without a confirmed id', async () => {
      mockState.activeWallet = 'MetaMask';
      mockSendCallsWithPaymaster.mockResolvedValue('0xhash');
      const eip5792 = { paymasterUrl: 'https://paymaster', calls: [{ to: '0x1' }], chainId: 1 };
      const paymasterSell = { ...(sell as object), depositTx: { eip5792 } } as never;
      const paymasterSwap = { ...(swap as object), depositTx: { eip5792 } } as never;

      mockConfirmSell.mockResolvedValueOnce({ id: 21 });
      await expect(helper().sendTransaction(paymasterSell)).resolves.toBe('21');
      expect(mockSendCallsWithPaymaster).toHaveBeenCalledWith(eip5792.calls, 'https://paymaster', 1);
      expect(mockConfirmSell).toHaveBeenCalledWith(7, { txHash: '0xhash' });

      mockConfirmSell.mockResolvedValueOnce({});
      await expect(helper().sendTransaction(paymasterSell)).rejects.toThrow('Failed to confirm sell transaction');

      mockConfirmSwap.mockResolvedValueOnce({ id: 22 });
      await expect(helper().sendTransaction(paymasterSwap)).resolves.toBe('22');
      expect(mockConfirmSwap).toHaveBeenCalledWith(8, { txHash: '0xhash' });

      mockConfirmSwap.mockResolvedValueOnce(undefined);
      await expect(helper().sendTransaction(paymasterSwap)).rejects.toThrow('Failed to confirm swap transaction');
      expect(mockMetaMaskCreate).not.toHaveBeenCalled();
    });

    it('fails a gasless sell without a confirmed id with its own message', async () => {
      mockState.activeWallet = 'MetaMask';
      mockSignEip7702.mockResolvedValue('signed-auth');
      mockConfirmSell.mockResolvedValueOnce({});
      const gaslessSell = { ...(sell as object), gaslessAvailable: true, eip7702Authorization: {} } as never;

      await expect(helper().sendTransaction(gaslessSell)).rejects.toThrow('Failed to execute gasless sell transaction');
    });

    it('sends through WalletConnect after switching the chain', async () => {
      mockState.activeWallet = 'WalletConnect';
      mockWalletConnectCreate.mockResolvedValue('0xwc');

      await expect(helper().sendTransaction(sell)).resolves.toBe('0xwc');
      expect(mockWalletConnectChange).toHaveBeenCalledWith('Ethereum');
      expect(mockWalletConnectCreate).toHaveBeenCalledWith(new BigNumber(1.5), asset, '0xuser', '0xdeposit');
    });

    it.each([
      ['PhantomSol', mockPhantomCreate],
      ['TrustSol', mockTrustSolCreate],
      ['TrustTrx', mockTrustTrxCreate],
      ['TronLinkTrx', mockTronLinkCreate],
    ])('sends through %s', async (wallet, create) => {
      mockState.activeWallet = wallet;
      create.mockResolvedValue(`${wallet}-tx`);

      await expect(helper().sendTransaction(swap)).resolves.toBe(`${wallet}-tx`);
      expect(create).toHaveBeenCalledWith(new BigNumber(2), asset, '0xuser', '0xswapdeposit');
    });
  });

  describe('canSendTransaction', () => {
    it('follows canClose without a wallet', () => {
      expect(helper().canSendTransaction()).toBe(false);
      mockState.canClose = true;
      expect(helper().canSendTransaction()).toBe(true);
    });

    it('is true for the wallets the app pays from and false otherwise, including a stored Alby session', () => {
      for (const wallet of ['MetaMask', 'WalletConnect', 'PhantomSol', 'TrustSol', 'Passkey']) {
        mockState.activeWallet = wallet;
        expect(helper().canSendTransaction()).toBe(true);
      }
      for (const wallet of ['Alby', 'TrustTrx', 'LedgerBtc', 'CliBtc']) {
        mockState.activeWallet = wallet;
        expect(helper().canSendTransaction()).toBe(false);
      }
    });
  });
});
