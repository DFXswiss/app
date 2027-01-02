import {
  Asset,
  AssetType,
  Blockchain,
  Sell,
  Swap,
  useAuthContext,
  useSell,
  useSwap,
  useWalletApi,
} from '@dfx.swiss/react';
import BigNumber from 'bignumber.js';
import { useMemo, useSyncExternalStore } from 'react';
import { DFX_SESSION_MISMATCH, dfxLoginAddress } from '../components/home/wallet/passkey-dfx-account';
import {
  type LoadBitcoinFees,
  PASSKEY_LOCKED,
  PASSKEY_PAYMENT_IN_FLIGHT,
  passkeyPaymentOutcome,
  passkeyResubmit,
  type SalePaymentOptions,
  sendPasskeyPayment,
} from '../components/home/wallet/passkey-payment';
import type { PreparedOutcome } from '../components/home/wallet/passkey-submit';
import {
  getOpenPasskey,
  reserveSellPayment,
  settleSellPayment,
  subscribeOpenPasskey,
} from '../components/home/wallet/passkey-session';
import { saleRequest } from '../components/home/wallet/passkey-sale';
import { loadPasskeySpendable } from '../components/home/wallet/passkey-spendable';
import { isEvmAsset } from '../components/home/wallet-trade-kit/evm-trade';
import { useAppHandlingContext } from '../contexts/app-handling.context';
import { AssetBalance, useBalanceContext } from '../contexts/balance.context';
import { WalletType, useWalletContext } from '../contexts/wallet.context';
import { TranslatedError } from '../util/translated-error';
import { useBlockchainBalance } from './blockchain-balance.hook';
import { Eip7702AuthorizationData, useMetaMask } from './wallets/metamask.hook';
import { usePhantom } from './wallets/phantom.hook';
import { useTronLinkTrx } from './wallets/tronlink-trx.hook';
import { useTrustSol } from './wallets/trust-sol.hook';
import { useTrustTrx } from './wallets/trust-trx.hook';
import { useWalletConnect } from './wallets/wallet-connect.hook';

// Extended Sell/Swap interface with gasless fields (from backend)
interface GaslessPaymentInfo {
  gaslessAvailable?: boolean;
  eip7702Authorization?: Eip7702AuthorizationData;
}

type SellWithGasless = Sell & GaslessPaymentInfo;
type SwapWithGasless = Swap & GaslessPaymentInfo;
export interface TxHelperInterface {
  // `address`: none where the paying wallet names none (the passkey wallet pays from its own addresses).
  getBalances: (
    assets: Asset[],
    address: string | undefined,
    blockchain?: Blockchain,
  ) => Promise<AssetBalance[] | undefined>;
  // `options` count for a payment of the passkey wallet only (SalePaymentOptions); any other wallet ignores them.
  sendTransaction: (tx: Sell | Swap, options?: SalePaymentOptions) => Promise<string>;
  // What wallet-api says of a passkey payment of which only the id of its prepare is known (passkeyPaymentOutcome).
  paymentOutcome: (prepareId: string) => Promise<PreparedOutcome>;
  // A passkey payment that failed after signing (submit-unknown or submit-refused) is submitted again as the same
  // signed payment, never prepared anew (BitcoinSend's contract); it holds the wallet's payment slot meanwhile.
  resubmitTransaction: (failure: unknown) => Promise<string>;
  // `order` names the kind of order when it matters for the wallet: the passkey wallet pays no swap of the app's /swap,
  // it swaps on its own page /wallet/swap.
  canSendTransaction: (order?: 'swap') => boolean;
}

// CAUTION: This is a helper hook for all blockchain transaction functionalities. Think about lazy loading, as soon as it gets bigger.
export function useTxHelper(): TxHelperInterface {
  const {
    createTransaction: createTransactionMetaMask,
    requestChangeToBlockchain: requestChangeToBlockchainMetaMask,
    sendCallsWithPaymaster,
    signEip7702Authorization,
  } = useMetaMask();
  const {
    createTransaction: createTransactionWalletConnect,
    requestChangeToBlockchain: requestChangeToBlockchainWalletConnect,
  } = useWalletConnect();
  const { createTransaction: createTransactionPhantomSol } = usePhantom();
  const { createTransaction: createTransactionTrustSol } = useTrustSol();
  const { createTransaction: createTransactionTrustTrx } = useTrustTrx();
  const { createTransaction: createTransactionTronLinkTrx } = useTronLinkTrx();
  const { getBalances: getParamBalances } = useBalanceContext();
  const { activeWallet } = useWalletContext();
  const { session } = useAuthContext();
  const { canClose } = useAppHandlingContext();
  const { getAddressBalances } = useBlockchainBalance();
  const { confirmSell } = useSell();
  const { confirmSwap } = useSwap();
  const passkey = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const walletApi = useWalletApi(passkey?.token);

  async function getBalances(
    assets: Asset[],
    address: string | undefined,
    blockchain?: Blockchain,
  ): Promise<AssetBalance[] | undefined> {
    // The passkey wallet pays from its own addresses, so a form names none: its balance is what it can spend, the
    // amount its send panel offers (passkey-spendable.ts), on its coin.
    if (activeWallet === WalletType.PASSKEY) return passkeyBalances(assets);
    if (!activeWallet || !address || !blockchain) return getParamBalances(assets);

    const supportedWallets = [
      WalletType.META_MASK,
      WalletType.WALLET_CONNECT,
      WalletType.LEDGER_ETH,
      WalletType.TREZOR_ETH,
      WalletType.BITBOX_ETH,
      WalletType.CLI_ETH,
      WalletType.PHANTOM_SOL,
      WalletType.TRUST_SOL,
      WalletType.CLI_SOL,
      WalletType.TRUST_TRX,
      WalletType.TRONLINK_TRX,
      WalletType.CLI_TRX,
    ];

    if (supportedWallets.includes(activeWallet)) {
      try {
        return await getAddressBalances(assets, address, blockchain);
      } catch {
        return undefined;
      }
    }

    // no balance available for unsupported wallets
    return undefined;
  }

  async function passkeyBalances(assets: Asset[]): Promise<AssetBalance[] | undefined> {
    const spendable = await loadPasskeySpendable();
    if (!spendable) return undefined;
    const amount = new BigNumber(spendable.sats).shiftedBy(-8).toNumber();
    const balances = assets
      .filter((asset) => (asset.blockchain as string) === spendable.blockchain && asset.type === AssetType.COIN)
      .map((asset) => ({ asset, amount }));
    // Assets of another chain (the app's /sell on another chain): the wallet knows no balance of them, which is no
    // balance of 0.
    return balances.length ? balances : undefined;
  }

  async function sendTransaction(tx: Sell | Swap, options?: SalePaymentOptions): Promise<string> {
    if (!activeWallet) throw new Error('No wallet connected');

    const asset = 'asset' in tx ? tx.asset : tx.sourceAsset;

    switch (activeWallet) {
      case WalletType.META_MASK:
        if (!session?.address) throw new Error('Address is not defined');

        await requestChangeToBlockchainMetaMask(asset.blockchain);

        // Cast to extended type to access gasless fields
        const txWithGasless = tx as SellWithGasless | SwapWithGasless;

        // EIP-7702 gasless transaction flow (NEW - preferred method)
        // Used when user has 0 ETH for gas - backend provides EIP-7702 authorization data
        if (txWithGasless.gaslessAvailable && txWithGasless.eip7702Authorization) {
          // Sign the EIP-7702 authorization
          const signedAuth = await signEip7702Authorization(txWithGasless.eip7702Authorization);

          // Send to backend's gasless endpoint
          if ('asset' in tx) {
            const result = await confirmSell(tx.id, { authorization: signedAuth } as any);
            if (!result?.id) throw new TranslatedError('Failed to execute gasless sell transaction');
            return result.id.toString();
          } else {
            const result = await confirmSwap(tx.id, { authorization: signedAuth } as any);
            if (!result?.id) throw new TranslatedError('Failed to execute gasless swap transaction');
            return result.id.toString();
          }
        }

        // EIP-5792 gasless transaction flow via wallet_sendCalls with paymaster (fallback)
        // Used when user has no ETH for gas - backend provides EIP-5792 paymaster data
        if (tx.depositTx?.eip5792) {
          const { paymasterUrl, calls, chainId } = tx.depositTx.eip5792;

          // Send transaction via wallet_sendCalls with paymaster sponsorship
          const txHash = await sendCallsWithPaymaster(calls, paymasterUrl, chainId);

          // Confirm the transaction with the backend using the txHash
          if ('asset' in tx) {
            const result = await confirmSell(tx.id, { txHash });
            if (!result?.id) throw new TranslatedError('Failed to confirm sell transaction');
            return result.id.toString();
          } else {
            const result = await confirmSwap(tx.id, { txHash });
            if (!result?.id) throw new TranslatedError('Failed to confirm swap transaction');
            return result.id.toString();
          }
        }

        return createTransactionMetaMask(new BigNumber(tx.amount), asset, session.address, tx.depositAddress);

      case WalletType.WALLET_CONNECT:
        if (!session?.address) throw new Error('Address is not defined');
        await requestChangeToBlockchainWalletConnect(asset.blockchain);
        return createTransactionWalletConnect(new BigNumber(tx.amount), asset, session.address, tx.depositAddress);

      case WalletType.PHANTOM_SOL:
        if (!session?.address) throw new Error('Address is not defined');
        return createTransactionPhantomSol(new BigNumber(tx.amount), asset, session.address, tx.depositAddress);

      case WalletType.TRUST_SOL:
        if (!session?.address) throw new Error('Address is not defined');
        return createTransactionTrustSol(new BigNumber(tx.amount), asset, session.address, tx.depositAddress);

      case WalletType.TRUST_TRX:
        if (!session?.address) throw new Error('Address is not defined');
        return createTransactionTrustTrx(new BigNumber(tx.amount), asset, session.address, tx.depositAddress);

      case WalletType.TRONLINK_TRX:
        if (!session?.address) throw new Error('Address is not defined');
        return createTransactionTronLinkTrx(new BigNumber(tx.amount), asset, session.address, tx.depositAddress);

      case WalletType.PASSKEY: {
        if (!('asset' in tx)) throw new TranslatedError('The DFX Web Wallet cannot pay this swap.');
        // The DFX session and type=Passkey can both come from the URL, so the session that created this
        // sell may belong to someone else. The open wallet pays only for its own DFX session: the
        // one signed in with its DFX login address, the same address usePasskeyDfxAccount() signs in with.
        // This way pays in Bitcoin, whatever the order names: an order of an EVM asset takes the wallet's EVM payment
        // (useSellPayment) and never this one, where its amount would be sent as BTC.
        if (isEvmAsset(asset)) throw new Error('An EVM order cannot be paid in Bitcoin.');
        const keys = getOpenPasskey()?.keys;
        if (!keys) throw new Error(PASSKEY_LOCKED);
        if (!session?.address || session.address !== dfxLoginAddress(keys)) throw new Error(DFX_SESSION_MISMATCH);
        // wallet-api prepares and submits; the device signs only after the fee check against
        // wallet-api's current rates (see passkey-payment.ts). The payment names the sale it pays (payout currency,
        // quoted proceeds, payout account masked on this device), so the wallet shows it as a sale from the first second.
        const sell = tx as Sell;
        const loadFees: LoadBitcoinFees = (blockchain) => walletApi.getBitcoinFees(blockchain);
        const sale = saleRequest({
          currency: sell.currency?.name,
          estimatedAmount: sell.estimatedAmount,
          iban: sell.beneficiary?.iban,
        });
        return options
          ? sendPasskeyPayment(tx.depositAddress, tx.amount, loadFees, sale, undefined, undefined, undefined, options)
          : sendPasskeyPayment(tx.depositAddress, tx.amount, loadFees, sale);
      }

      default:
        throw new Error('Not supported yet');
    }
  }

  async function resubmitTransaction(failure: unknown): Promise<string> {
    const session = getOpenPasskey();
    if (!session?.keys) throw new Error(PASSKEY_LOCKED);
    const slot: { operation?: Promise<{ txid: string }> } = {};
    const operation = Promise.resolve().then(() => {
      if (!reserveSellPayment(session, slot.operation as Promise<{ txid: string }>)) {
        throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
      }
      return passkeyResubmit(failure);
    });
    slot.operation = operation;
    try {
      return (await operation).txid;
    } finally {
      settleSellPayment(session, operation);
    }
  }

  function canSendTransaction(order?: 'swap'): boolean {
    if (!activeWallet) return canClose;

    switch (activeWallet) {
      case WalletType.META_MASK:
      case WalletType.WALLET_CONNECT:
      case WalletType.PHANTOM_SOL:
      case WalletType.TRUST_SOL:
        return true;

      case WalletType.PASSKEY: {
        // The passkey wallet pays a swap only on its own page /wallet/swap (sendTransaction refuses it here), so the
        // app's swap screen offers the manual transfer instead of a payment that always fails.
        if (order === 'swap') return false;
        // Only an open wallet signs, and only for its own DFX session. After a reload (the DFX session
        // survives; the key ring comes back only when /wallet restores the kept session, see passkey-reload.ts)
        // or with a session of someone else, the screen offers the manual
        // transfer instead of a payment that sendTransaction would refuse.
        const keys = passkey?.keys;
        return Boolean(keys && session?.address && session.address === dfxLoginAddress(keys));
      }

      default:
        return false;
    }
  }
  return useMemo(
    () => ({
      getBalances,
      sendTransaction,
      paymentOutcome: passkeyPaymentOutcome,
      resubmitTransaction,
      canSendTransaction,
    }),
    [
      createTransactionMetaMask,
      createTransactionWalletConnect,
      activeWallet,
      session,
      getParamBalances,
      getAddressBalances,
      requestChangeToBlockchainMetaMask,
      requestChangeToBlockchainWalletConnect,
      canClose,
      sendCallsWithPaymaster,
      signEip7702Authorization,
      confirmSell,
      confirmSwap,
      walletApi,
      passkey,
    ],
  );
}
