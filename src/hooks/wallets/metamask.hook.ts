import { Asset, AssetType, Blockchain, Eip5792Call } from '@dfx.swiss/react';
import BigNumber from 'bignumber.js';
import { Buffer } from 'buffer';
import { useMemo } from 'react';
import { isMobile } from 'react-device-detect';
import { FeatureFlags } from '../../config/feature-flags';
import { AssetBalance } from '../../contexts/balance.context';
import { PENDING_WALLET_REQUEST_HINT } from '../../util/pending-wallet-request';
import { TranslatedError } from '../../util/translated-error';
import { USER_REJECTED_CODE, UserRejectedError } from '../../util/user-rejection';
import { timeout } from '../../util/utils';
import { useWeb3 } from '../web3.hook';
import { injectedProvider, pinnedInjectedWallet } from './injected-provider';
import {
  callToken,
  checkAddress,
  encodeTransfer,
  getAccounts,
  getBalance,
  getChainId,
  personalSign,
  requestAccounts,
  sendTransaction as sendMinedTransaction,
  submitTransaction,
  toChecksumAddress,
  tokenAddress,
  toWei,
} from './injected-rpc';

export enum WalletType {
  RABBY = 'Rabby',
  META_MASK = 'MetaMask',
  IN_APP_BROWSER = 'InAppBrowser',
}

export interface Eip7702AuthorizationData {
  contractAddress: string;
  chainId: number;
  nonce: number;
  typedData: {
    domain: Record<string, unknown>;
    types: Record<string, Array<{ name: string; type: string }>>;
    primaryType: string;
    message: Record<string, unknown>;
  };
}

export interface SignedEip7702Authorization {
  chainId: number;
  address: string;
  nonce: number;
  r: string;
  s: string;
  yParity: number;
}

// a transaction built by the API, handed to the wallet unchanged (hex quantities); the wallet sets the fee
export interface WalletTransaction {
  chainId: string;
  from: string;
  to: string;
  data: string;
  value: string;
}

/**
 * An amount as text for a request. bignumber.js writes exponent notation below 1e-7 and from 1e21 on, which no request
 * takes, so an amount with at most `decimals` decimals is written plainly; one with more keeps its text and fails with
 * the same error as with web3.
 */
function amountText(amount: BigNumber, decimals: number): string {
  return Number(amount.decimalPlaces()) <= decimals ? amount.toFixed() : amount.toString();
}

export interface MetaMaskInterface {
  isInstalled: () => boolean;
  getWalletType: () => WalletType | undefined;
  register: (
    onAccountChanged: (account?: string) => void,
    onBlockchainChanged: (blockchain?: Blockchain) => void,
  ) => void;
  onWalletChange: (listener: () => void) => () => void;
  getAccount: () => Promise<string | undefined>;
  requestAccount: () => Promise<string | undefined>;
  requestBlockchain: () => Promise<Blockchain | undefined>;
  requestChainId: () => Promise<number>;
  requestChangeToBlockchain: (blockchain?: Blockchain) => Promise<void>;
  requestBalance: (account: string) => Promise<string | undefined>;
  sign: (address: string, message: string) => Promise<string>;
  addContract: (asset: Asset, svgData: string, currentBlockchain?: Blockchain) => Promise<boolean>;
  readBalance: (asset: Asset, address?: string, passOnException?: boolean) => Promise<AssetBalance>;
  createTransaction: (
    amount: BigNumber,
    asset: Asset,
    from: string,
    to: string,
    config?: { isWeiAmount?: boolean; gasPrice?: number },
  ) => Promise<string>;
  sendTransaction: (transaction: WalletTransaction) => Promise<string>;
  sendCallsWithPaymaster: (calls: Eip5792Call[], paymasterUrl: string, chainId: number) => Promise<string>;
  supportsEip5792Paymaster: (chainId: number) => Promise<boolean>;
  signEip7702Authorization: (authData: Eip7702AuthorizationData) => Promise<SignedEip7702Authorization>;
}

// JSON-RPC 'resource unavailable', which MetaMask sends while a request of the same page is still open
const PENDING_REQUEST_CODE = -32002;

interface MetaMaskError {
  code: number;
  message: string;
}

export function useMetaMask(): MetaMaskInterface {
  const { toBlockchain, toChainHex, toChainObject } = useWeb3();

  // the wallet the user chose for the login (switch walletLoginResilience), else window.ethereum
  function ethereum(): any {
    return injectedProvider();
  }

  function isInstalled(): boolean {
    if (pinnedInjectedWallet()) return true;

    const eth = ethereum();
    return Boolean(eth && (eth.isMetaMask || eth.isRabby || eth.isCoinbaseWallet || eth.isTrust));
  }

  function getWalletType(): WalletType | undefined {
    const eth = ethereum();
    if (eth) {
      const hasInAppWalletAgent = /MetaMask|CoinbaseWallet|Trust|Rainbow|Zerion/i.test(window.navigator.userAgent);
      const isInApp = (eth.isTrust || eth.isCoinbaseWallet) && isMobile;

      if (hasInAppWalletAgent || isInApp) return WalletType.IN_APP_BROWSER;

      if (eth.isRabby) return WalletType.RABBY;
      if (eth.isMetaMask) return WalletType.META_MASK;
    }
  }

  function register(
    onAccountChanged: (account?: string) => void,
    onBlockchainChanged: (blockchain?: Blockchain) => void,
  ) {
    // a failure reports no account and no chain
    getAccounts(ethereum()).then(
      (accounts) => onAccountChanged(verifyAccount(accounts)),
      () => onAccountChanged(undefined),
    );
    getChainId(ethereum()).then(
      (chainId) => onBlockchainChanged(toBlockchain(chainId)),
      () => onBlockchainChanged(undefined),
    );
    ethereum()?.on('accountsChanged', (accounts: string[]) => {
      onAccountChanged(verifyAccount(accounts));
    });
    ethereum()?.on('chainChanged', (chainId: string) => {
      onBlockchainChanged(toBlockchain(chainId));
    });
  }

  // calls the listener whenever the wallet switches its account or its network; returns the unsubscribe
  function onWalletChange(listener: () => void): () => void {
    const eth = ethereum();
    eth?.on('accountsChanged', listener);
    eth?.on('chainChanged', listener);

    return () => {
      eth?.removeListener('accountsChanged', listener);
      eth?.removeListener('chainChanged', listener);
    };
  }

  async function getAccount(): Promise<string | undefined> {
    return verifyAccount(await getAccounts(ethereum()));
  }

  async function checkConnection(): Promise<void> {
    // With walletLoginResilience a wallet that does not answer in time no longer reloads the page, which could repeat
    // on every load; the connection request after it is asked all the same.
    if (FeatureFlags.walletLoginResilience) {
      await timeout(getAccount(), 1000).catch(() => undefined);
      return;
    }

    return timeout(getAccount(), 1000).catch((e) => e.message.includes('Timeout') && window.location.reload());
  }

  async function requestAccount(): Promise<string | undefined> {
    await checkConnection();

    try {
      const accounts = await requestAccounts(ethereum());
      return verifyAccount(accounts);
    } catch (e) {
      handleError(e as MetaMaskError);
    }
  }

  async function requestBlockchain(): Promise<Blockchain | undefined> {
    return toBlockchain(await getChainId(ethereum()));
  }

  async function requestChainId(): Promise<number> {
    return getChainId(ethereum());
  }

  async function requestChangeToBlockchain(blockchain?: Blockchain): Promise<void> {
    if (!blockchain) return;

    const chainId = toChainHex(blockchain);
    if (!chainId) return;

    return ethereum()
      .request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] })
      .catch((e: MetaMaskError) => {
        // 4902 chain is not yet added to MetaMask, therefore add chainId to MetaMask
        if (e && e.code === 4902) {
          return requestAddChainId(blockchain);
        }

        handleError(e);
      });
  }

  async function requestAddChainId(blockchain: Blockchain): Promise<void> {
    const chain = toChainObject(blockchain);

    return ethereum()
      .request({
        method: 'wallet_addEthereumChain',
        params: [chain],
      })
      .catch((e: MetaMaskError | undefined) => {
        // a cancel ends without an error, a rejection without any value gets a generic one
        if (!e || e.code === USER_REJECTED_CODE) handleError(e);

        throw e;
      });
  }

  async function requestBalance(account: string): Promise<string | undefined> {
    return getBalance(ethereum(), account);
  }

  async function sign(address: string, message: string): Promise<string> {
    return personalSign(ethereum(), message, address).catch(handleError);
  }

  async function addContract(asset: Asset, svgData: string, currentBlockchain?: Blockchain): Promise<boolean> {
    if (asset.blockchain !== currentBlockchain) {
      await requestChangeToBlockchain(asset.blockchain);
      return false;
    }

    const symbol = await callToken(ethereum(), asset.chainId, 'symbol');
    const decimals = await callToken(ethereum(), asset.chainId, 'decimals');

    return ethereum().request({
      method: 'wallet_watchAsset',
      params: {
        type: 'ERC20',
        options: {
          address: asset.chainId,
          symbol,
          decimals,
          image: `data:image/svg+xml;base64,${Buffer.from(svgData).toString('base64')}`,
        },
      },
      id: Math.round(Math.random() * 10000),
    });
  }

  function verifyAccount(accounts: string[]): string | undefined {
    if ((accounts?.length ?? 0) <= 0) return undefined;
    // check if address is valid
    return toChecksumAddress(accounts[0]);
  }

  // decimals as the token returns them, a decimal string
  function toUsableNumber(balance: any, decimals: any = 18): BigNumber {
    return new BigNumber(balance).dividedBy(Math.pow(10, decimals));
  }

  async function readBalance(asset: Asset, address?: string, throwExceptions?: boolean): Promise<AssetBalance> {
    if (!address || !asset) {
      if (throwExceptions) throw new Error('No address or asset provided');

      return { asset, amount: 0 };
    }

    try {
      if (asset.type === AssetType.COIN) {
        // web3 threw a wrong address at once, into the catch below; a failure of the wallet passes on unchanged
        checkAddress(address);
        return getBalance(ethereum(), address).then((balance) => ({
          asset,
          amount: toUsableNumber(balance).toNumber(),
        }));
      }

      const decimals = await callToken(ethereum(), asset.chainId, 'decimals');
      const balance = await callToken(ethereum(), asset.chainId, 'balanceOf', [address]);
      return { asset, amount: toUsableNumber(balance, decimals).toNumber() };
    } catch (e) {
      if (throwExceptions) throw e;

      return { asset, amount: 0 };
    }
  }

  async function createTransaction(
    amount: BigNumber,
    asset: Asset,
    from: string,
    to: string,
    config?: { isWeiAmount?: boolean; gasPrice?: number },
  ): Promise<string> {
    const weiAmount = amountText(amount, 0);

    // the empty fee fields, as web3 sent them, leave the fees to the wallet
    if (asset.type === AssetType.COIN) {
      return sendMinedTransaction(ethereum(), {
        from,
        to,
        value: config?.isWeiAmount ? weiAmount : toWei(amountText(amount, 18)),
        maxPriorityFeePerGas: null,
        maxFeePerGas: null,
        gasPrice: config?.gasPrice,
      });
    } else {
      const token = tokenAddress(asset.chainId);

      let adjustedAmount = weiAmount;
      if (!config?.isWeiAmount) {
        const decimals = await callToken(ethereum(), token, 'decimals');
        adjustedAmount = amount.multipliedBy(Math.pow(10, decimals as any)).toFixed();
      }

      // web3's contract send refused a sender that is no address before it encoded the function, an empty one after
      if (from) checkAddress(from);
      const data = encodeTransfer(to, adjustedAmount);
      // web3's contract send left out a gas price that is not set or zero
      return sendMinedTransaction(
        ethereum(),
        {
          from,
          maxPriorityFeePerGas: null,
          maxFeePerGas: null,
          gasPrice: config?.gasPrice ? String(config.gasPrice) : undefined,
          data,
          gas: undefined,
          to: token,
        },
        true,
      );
    }
  }

  // hands the transaction to the wallet as it is and returns its hash as soon as the wallet answers, without waiting
  // for it to be mined; the wallet refuses a transaction for another network than its current one
  async function sendTransaction(transaction: WalletTransaction): Promise<string> {
    return submitTransaction(ethereum(), transaction).catch(handleError);
  }

  /**
   * Check if the wallet supports EIP-5792 paymaster service
   */
  async function supportsEip5792Paymaster(chainId: number): Promise<boolean> {
    try {
      const account = await getAccount();
      if (!account) return false;

      const capabilities = await ethereum().request({
        method: 'wallet_getCapabilities',
        params: [account],
      });

      const chainHex = `0x${chainId.toString(16)}`;
      return capabilities?.[chainHex]?.paymasterService?.supported === true;
    } catch {
      return false;
    }
  }

  /**
   * Wait for wallet_sendCalls transaction to be confirmed
   */
  async function waitForCallsStatus(callsId: string): Promise<string> {
    const maxAttempts = 120; // 2 minutes
    for (let i = 0; i < maxAttempts; i++) {
      const status = await ethereum().request({
        method: 'wallet_getCallsStatus',
        params: [callsId],
      });

      if (status.status === 'CONFIRMED') {
        return status.receipts[0].transactionHash;
      }
      if (status.status === 'FAILED') {
        throw new TranslatedError('Transaction failed');
      }

      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new TranslatedError('Transaction timeout - please check your wallet');
  }

  /**
   * Sign EIP-7702 authorization for gasless transactions
   * This allows the user's EOA to temporarily delegate to a smart contract
   */
  async function signEip7702Authorization(authData: Eip7702AuthorizationData): Promise<SignedEip7702Authorization> {
    try {
      const account = await getAccount();
      if (!account) throw new Error('No account connected');

      // Sign the typed data using eth_signTypedData_v4
      const signature = await ethereum().request({
        method: 'eth_signTypedData_v4',
        params: [account, JSON.stringify(authData.typedData)],
      });

      // Parse signature into r, s, v components
      const r = signature.slice(0, 66);
      const s = '0x' + signature.slice(66, 130);
      const v = parseInt(signature.slice(130, 132), 16);

      // Convert v to yParity (EIP-155: v = 27 or 28, yParity = 0 or 1)
      const yParity = v - 27;

      return {
        chainId: authData.chainId,
        address: authData.contractAddress,
        nonce: authData.nonce,
        r,
        s,
        yParity,
      };
    } catch (e) {
      return handleError(e as MetaMaskError);
    }
  }

  /**
   * Send transaction via EIP-5792 wallet_sendCalls with paymaster sponsorship
   */
  async function sendCallsWithPaymaster(calls: Eip5792Call[], paymasterUrl: string, chainId: number): Promise<string> {
    try {
      const account = await getAccount();
      if (!account) throw new Error('No account connected');

      const chainHex = `0x${chainId.toString(16)}`;

      // Check if wallet supports paymaster
      const supported = await supportsEip5792Paymaster(chainId);
      if (!supported) {
        throw new TranslatedError(
          'Your wallet does not support gasless transactions. Please update MetaMask to v12.20+ and enable Smart Account.',
        );
      }

      // Send calls with paymaster capability
      const result = await ethereum().request({
        method: 'wallet_sendCalls',
        params: [
          {
            version: '1.0',
            chainId: chainHex,
            from: account,
            calls: calls.map((c) => ({
              to: c.to,
              data: c.data,
              value: c.value,
            })),
            capabilities: {
              paymasterService: { url: paymasterUrl },
            },
          },
        ],
      });

      // Wait for transaction confirmation
      return await waitForCallsStatus(result.id ?? result);
    } catch (e) {
      return handleError(e as MetaMaskError);
    }
  }

  function handleError(e: MetaMaskError | undefined): never {
    switch (e?.code) {
      // carries the code, which the transaction screens check to keep the user on the form
      case USER_REJECTED_CODE:
        throw new UserRejectedError();

      // a request of the same page is still open in the wallet
      case PENDING_REQUEST_CODE:
        throw new TranslatedError(PENDING_WALLET_REQUEST_HINT);
    }

    // a wallet may reject without any value
    throw e ?? new Error('An unexpected error occurred.');
  }

  return useMemo(
    () => ({
      isInstalled,
      getWalletType,
      register,
      onWalletChange,
      getAccount,
      requestAccount,
      requestBlockchain,
      requestChainId,
      requestChangeToBlockchain,
      requestBalance,
      sign,
      addContract,
      readBalance,
      createTransaction,
      sendTransaction,
      sendCallsWithPaymaster,
      supportsEip5792Paymaster,
      signEip7702Authorization,
    }),
    [toBlockchain, toChainHex, toChainObject],
  );
}
