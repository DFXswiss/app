import { Asset, AssetType, Blockchain } from '@dfx.swiss/react';
import {
  BaseError,
  Connector,
  getConnection,
  getConnections,
  getConnectorClient,
  getConnectors,
  readContract,
  sendTransaction,
  simulateContract,
  switchChain,
  watchConnection,
  connect as wagmiConnect,
  disconnect as wagmiDiconnect,
  reconnect as wagmiReconnect,
  signMessage as wagmiSignMessage,
  writeContract,
} from '@wagmi/core';
import BigNumber from 'bignumber.js';
import { useEffect, useMemo, useState } from 'react';
import { isMobile } from 'react-device-detect';
import type { Address } from 'viem';
import { numberToHex, parseEther, parseUnits, UserRejectedRequestError } from 'viem';
import { estimateGas } from 'viem/actions';
import ERC20_ABI from '../../static/erc20.abi.json';
import { hasUserRejectedCode, USER_REJECTED_CODE, UserRejectedError } from '../../util/user-rejection';
import { config, WALLET_CONNECT_PROJECT_ID } from '../../wagmi.config';
import { useWeb3 } from '../web3.hook';

// WalletConnect answers a request the user rejected with code 5000 (CAIP-25), which viem also counts as a rejection
const WALLET_CONNECT_REJECTED_CODE = 5000;

export interface WalletConnectInterface {
  connect: (blockchain: Blockchain, onConnectUri: (uri: string) => void) => Promise<string>;
  signMessage: (msg: string, address: string, blockchain: Blockchain) => Promise<string>;
  requestChangeToBlockchain: (blockchain?: Blockchain) => Promise<void>;
  createTransaction: (amount: BigNumber, asset: Asset, from: string, to: string) => Promise<string>;
  wallets: DeepWallet[];
}

interface WalletConnectProvider {
  events: {
    on: (event: 'display_uri' | 'chainChanged', listener: (value: string) => void) => void;
    removeListener: (event: 'display_uri' | 'chainChanged', listener: (value: string) => void) => void;
  };
  // the chain the provider is on
  chainId?: number;
  // the UniversalProvider, a private field of EthereumProvider
  signer?: { events?: SessionEvents };
  // the WalletConnect session, undefined while there is none
  session?: unknown;
}

// how long the app waits for the wallet to follow a chain switch, as the switch before a send always did
const CHAIN_SWITCH_WAIT_MS = 5000;

// how long a signature or a send waits for a reconnect (after a reload) or a connect that is still running
const CONNECTION_WAIT_MS = 10000;

type Emit = (event: string, ...args: unknown[]) => boolean;
interface SessionEvents {
  emit?: Emit;
}

// the emitter's own emit and the number of the app's switches that run on it at the moment, per emitter of a session
const sessionAccountGuards = new WeakMap<SessionEvents, { emit: Emit; switches: number }>();

// the emitters of a session that already drop the empty account list of a chain change, for the life of the provider
const chainChangeFilters = new WeakSet<SessionEvents>();

export interface WalletListings {
  listings: Record<string, WalletListing>;
}

export interface WalletListing {
  id: string;
  name: string;
  desktop: { native: string };
  mobile: { native: string };
  image_url: { md: string };
}

export interface DeepWallet {
  id: string;
  name: string;
  deepLink: string;
  imageUrl: string;
}

export function useWalletConnect(): WalletConnectInterface {
  const { toChainId } = useWeb3();
  const [wallets, setWallets] = useState<DeepWallet[]>([]);

  useEffect(() => {
    getWallets().then(setWallets);
    // restores a session of an earlier visit; without it the user connects again, so a failure only gets logged
    reconnect().catch((error) => console.warn('Failed to reconnect WalletConnect:', error.message));
  }, []);

  function getWalletConnectConnector(): Connector {
    const walletConnectConnector = getConnectors(config).find((connector) => connector.id === 'walletConnect');
    if (!walletConnectConnector) throw new Error('WalletConnect connector not found');
    return walletConnectConnector;
  }

  async function getWallets(): Promise<DeepWallet[]> {
    return fetch(`https://explorer-api.walletconnect.com/v3/wallets?projectId=${WALLET_CONNECT_PROJECT_ID}`)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(response.statusText);
        }

        const { listings }: WalletListings = await response.json();

        return Object.values(listings)
          .map((w) => ({
            id: w.id,
            name: w.name,
            deepLink: isMobile ? w.mobile.native : w.desktop.native,
            imageUrl: w.image_url.md,
          }))
          .filter((w) => w.deepLink);
      })
      .catch((error) => {
        console.warn('Failed to fetch WalletConnect wallets:', error.message);
        return []; // Return empty array on error for local development
      });
  }

  async function connect(blockchain: Blockchain, onConnectUri: (uri: string) => void): Promise<string> {
    let provider: WalletConnectProvider | undefined;
    try {
      await disconnect();
      const connector = getWalletConnectConnector();
      provider = (await connector.getProvider()) as WalletConnectProvider;
      keepAccountsOnChainChange(provider);
      provider.events.on('display_uri', onConnectUri);

      const { accounts } = await wagmiConnect(config, {
        // a string on purpose: a numeric chainId would make the post-connect switch of connectors 8 hang; the string
        // finds no configured chain there, so that switch is skipped as on develop
        chainId: toChainId(blockchain) as any,
        connector,
      });

      return accounts[0];
    } catch (error) {
      return handleError(error);
    } finally {
      // the provider lives as long as the page, so a listener of an earlier attempt would show its URI again
      provider?.events.removeListener('display_uri', onConnectUri);
    }
  }

  async function disconnect(): Promise<void> {
    try {
      await wagmiDiconnect(config, { connector: getWalletConnectConnector() });
    } catch (error) {
      handleError(error);
    }
  }

  async function reconnect(): Promise<void> {
    try {
      const connector = getWalletConnectConnector();
      // before a connection can exist: a chain change in the wallet must not end it (see keepAccountsOnChainChange)
      keepAccountsOnChainChange((await connector.getProvider()) as WalletConnectProvider);

      const { isDisconnected } = getConnection(config);
      if (isDisconnected) {
        await wagmiReconnect(config, { connectors: [getWalletConnectConnector()] });
      }
    } catch (error) {
      handleError(error);
    }
  }

  async function signMessage(msg: string, address: string, _blockchain: Blockchain): Promise<string> {
    try {
      const connector = getWalletConnectConnector();
      // without a session develop ended the signature as a cancel (code 4001), so the app keeps doing that, also when
      // the session is left without a connection
      if (!(await isConnected(connector))) throw new UserRejectedError();

      return await wagmiSignMessage(config, {
        message: msg,
        account: address as any,
        connector,
      });
    } catch (error) {
      handleError(error);
    }
  }

  async function requestChangeToBlockchain(blockchain?: Blockchain): Promise<void> {
    if (!blockchain) return;
    const chainId = Number(toChainId(blockchain));

    try {
      if (getConnection(config).chainId !== chainId) {
        const connector = getWalletConnectConnector();
        // the wait for the wallet to follow runs inside the guard: after a chain the wallet had to add, its chainChanged
        // event (with the empty account list) may arrive after its answer
        await keepSessionAccounts(connector, async () => {
          if (!(await switchInWallet(connector, chainId))) {
            await switchChain(config, { chainId: chainId as any, connector });
          }
          await new Promise((resolve) => setTimeout(resolve, CHAIN_SWITCH_WAIT_MS)); // delay to allow chain switch in wallet
        });
      }
    } catch (error) {
      if (!(error instanceof UserRejectedRequestError)) handleError(error);
      throw fromWalletAnswer(error);
    }
  }

  // wagmi's WalletConnect connector reports any failed chain switch as UserRejectedRequestError, also when the wallet
  // could not add the chain or the session does not allow the switch, so only the wallet's own answer in `cause` tells
  // a cancel apart: its code, or without one the message the connector itself checks for a rejected switch
  function fromWalletAnswer(error: UserRejectedRequestError): Error {
    const { code, message } = (error.cause ?? {}) as { code?: unknown; message?: unknown };
    const isRejection =
      typeof code === 'number'
        ? code === USER_REJECTED_CODE || code === WALLET_CONNECT_REJECTED_CODE
        : /user rejected/i.test(String(message));
    if (isRejection) return new UserRejectedError();

    return new Error(typeof message === 'string' && message ? message : 'An unexpected error occurred.');
  }

  // Whether the WalletConnect connection can be used: the provider holds a session and wagmi holds a connection with an
  // account for the connector. Without a session (ended in the wallet, expired, or not restored after a reload)
  // @wagmi/core 3 fails a request before the wallet is asked, with other errors than develop had. With a session but
  // without a connection (the connector disconnected on an empty account list, or was not reconnected after a reload) the
  // connector has removed its chainChanged listener, so a switch inside a send would wait for it forever.
  // A reconnect that still runs (after a reload) is waited for first: until it ends, wagmi holds only the connection
  // saved by the previous page load, under that load's connector uid.
  async function isConnected(connector: Connector): Promise<boolean> {
    const provider = (await connector.getProvider()) as WalletConnectProvider;
    if (provider.session === undefined) return false;

    await connectionSettled();
    return getConnections(config).some(
      (connection) => connection.connector.uid === connector.uid && connection.accounts.length > 0,
    );
  }

  // Resolves at once unless wagmi is reconnecting or connecting, else when it has ended that, at the latest after
  // CONNECTION_WAIT_MS. @wagmi/core 3.6.10 restores the connections of the previous page load from its storage with that
  // load's connector uid, and its reconnect adds the connector's own connection only after the provider has started and
  // the connector has reconnected (actions/reconnect.ts).
  function connectionSettled(): Promise<void> {
    const isPending = (status: string) => status === 'reconnecting' || status === 'connecting';
    if (!isPending(getConnection(config).status)) return Promise.resolve();

    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        unwatch();
        resolve();
      };
      const unwatch = watchConnection(config, {
        onChange: ({ status }) => {
          if (!isPending(status)) done();
        },
      });
      const timer = setTimeout(done, CONNECTION_WAIT_MS);
    });
  }

  // Runs a chain switch of the app so that the WalletConnect connection keeps the session's account, as with the
  // provider of @wagmi/connectors 5. @walletconnect/universal-provider from 2.19.2 on (2.26.1 here) emits
  // `accountsChanged` with an empty list when the wallet switches to a chain the session lists no account for
  // (`emitAccountsChangedOnChainChange`); EthereumProvider then clears its accounts and the connector disconnects. While
  // the switch runs, only that empty list is dropped at the UniversalProvider's emitter (the provider's `signer`); every
  // other event passes. Without that emitter the switch runs unchanged. Switches that overlap share one wrapper per
  // emitter, and the emitter's own `emit` comes back when the last of them has ended.
  // With `chainId` (a step of a send, which switches through the connector and may add the chain first), the guard stays
  // after the step until the provider is on that chain, at most as long as the wait after the app's own switch: a wallet
  // that had to add the chain may report the switch, and with it the empty list, only after its answer.
  async function keepSessionAccounts<T>(connector: Connector, run: () => Promise<T>, chainId?: number): Promise<T> {
    const provider = (await connector.getProvider()) as WalletConnectProvider;
    // the guard below restores the emit it found, so the filter of every chain change has to be in place first
    keepAccountsOnChainChange(provider);
    const events = provider.signer?.events;
    if (!events) return run();

    let guard = sessionAccountGuards.get(events);
    if (!guard) {
      const emit = events.emit;
      if (typeof emit !== 'function') return run();

      guard = { emit, switches: 0 };
      sessionAccountGuards.set(events, guard);
      events.emit = (event: string, ...args: unknown[]) =>
        event === 'accountsChanged' && (args[0] as unknown[] | undefined)?.length === 0
          ? false
          : emit.call(events, event, ...args);
    }

    guard.switches++;
    try {
      const result = await run();
      if (chainId !== undefined) await providerOnChain(provider, chainId);
      return result;
    } finally {
      guard.switches--;
      if (guard.switches === 0) {
        events.emit = guard.emit;
        sessionAccountGuards.delete(events);
      }
    }
  }

  // Keeps the connection and its account when the wallet changes to a chain the session lists no account for, also when
  // the user changes it in the wallet (a chain outside the app's wagmi chains, for example), as the provider of
  // @wagmi/connectors 5 did. The UniversalProvider (2.26.1) runs every chain change through `onChainChanged`, which emits
  // `chainChanged` and then, in the same call, the session's accounts on the new chain (`emitAccountsChangedOnChainChange`),
  // an empty list for such a chain; EthereumProvider would clear its accounts and the connector disconnect on it. For the
  // life of the provider, only an empty `accountsChanged` that follows a `chainChanged` in the same task is dropped:
  // an empty list the wallet sends on its own arrives in a later task and still disconnects, and a change back to a chain
  // of the session passes its accounts. Without the emitter, or without its emit, nothing changes.
  function keepAccountsOnChainChange(provider: WalletConnectProvider): void {
    const events = provider.signer?.events;
    const emit = events?.emit;
    if (!events || typeof emit !== 'function' || chainChangeFilters.has(events)) return;

    chainChangeFilters.add(events);
    let changingChain = false;
    events.emit = (event: string, ...args: unknown[]) => {
      if (event === 'chainChanged') {
        changingChain = true;
        queueMicrotask(() => (changingChain = false));
      } else if (changingChain && event === 'accountsChanged' && (args[0] as unknown[] | undefined)?.length === 0) {
        return false;
      }
      return emit.call(events, event, ...args);
    };
  }

  // Resolves when the provider reports the chain, at once when it is on it already or does not tell its chain, and at the
  // latest after CHAIN_SWITCH_WAIT_MS. The UniversalProvider emits chainChanged and then, in the same call, the
  // accounts of the chain, so the guard is still in place when the empty list follows the event.
  function providerOnChain(provider: WalletConnectProvider, chainId: number): Promise<void> {
    if (typeof provider.chainId !== 'number' || provider.chainId === chainId) return Promise.resolve();

    return new Promise((resolve) => {
      const timer: { id?: ReturnType<typeof setTimeout> } = {};
      const onChainChanged = (chain: string) => {
        if (Number(chain) === chainId) done();
      };
      const done = () => {
        clearTimeout(timer.id);
        provider.events.removeListener('chainChanged', onChainChanged);
        resolve();
      };
      provider.events.on('chainChanged', onChainChanged);
      timer.id = setTimeout(done, CHAIN_SWITCH_WAIT_MS);
    });
  }

  // Asks the wallet itself first, because wagmi's connector recognises a rejected switch only by its message and
  // otherwise asks the wallet to add the chain. The wallet's code decides a cancel; any other failure is left to wagmi,
  // which also adds a chain the wallet does not know. Returns whether the wallet switched.
  async function switchInWallet(connector: Connector, chainId: number): Promise<boolean> {
    const provider = (await connector.getProvider()) as {
      request: (args: { method: string; params: unknown[] }) => Promise<unknown>;
    };

    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: numberToHex(chainId) }] });
      return true;
    } catch (error) {
      const { code } = (error ?? {}) as { code?: unknown };
      if (code === USER_REJECTED_CODE || code === WALLET_CONNECT_REJECTED_CODE) throw new UserRejectedError();
      return false;
    }
  }

  async function createTransaction(amount: BigNumber, asset: Asset, from: string, to: string): Promise<string> {
    try {
      if (asset.type === AssetType.COIN) {
        const connector = getWalletConnectConnector();
        // without a session develop ended a coin send as a cancel (code 4001), so the app keeps doing that, also when
        // the session is left without a connection (where a send on another chain never settled before)
        if (!(await isConnected(connector))) throw new UserRejectedError();
        const chainId = Number(toChainId(asset.blockchain));
        const transaction = {
          to: to as Address,
          value: parseEther(amount.toString()),
          data: '0x' as const, // needed for Trust Wallet
        };

        // @wagmi/core 2.x estimated the gas of a send with data on the connector's client before it asked the wallet,
        // and 3.x no longer does: estimate it the same way, so the wallet gets the gas and a send that cannot succeed
        // fails here before the wallet opens
        // no chain assertion, as in 2.x: when the wallet is on another chain, getProvider({ chainId }) switches it
        // instead of failing before any request (3.x's own sendTransaction does not assert here either)
        const client = await keepSessionAccounts(
          connector,
          () =>
            getConnectorClient(config, {
              account: from as Address,
              assertChainId: false,
              chainId: chainId as any,
              connector,
            }),
          chainId,
        );
        const gas = await estimateGas(client, {
          ...transaction,
          account: from as Address,
          chain: { id: chainId },
        } as any);

        // the send also gets the connector's provider for the chain, which switches the wallet when it is elsewhere
        return await keepSessionAccounts(
          connector,
          () =>
            sendTransaction(config, {
              connector,
              account: from as any,
              chainId: chainId as any,
              ...transaction,
              gas,
            }),
          chainId,
        );
      } else {
        // readContract reads through the public client of the chain and never switches the wallet
        const decimals = (await readContract(config, {
          abi: ERC20_ABI,
          address: asset.chainId as any,
          functionName: 'decimals',
          chainId: Number(toChainId(asset.blockchain)) as any,
        })) as number;

        // simulateContract without an account gets it from the connector's client for the chain, and writeContract the
        // client for the request's chain: both switch the wallet when it is on another chain
        const connector = getWalletConnectConnector();
        // without a session develop failed a token send with an ordinary error (not a cancel), so the screens show
        // their retry message; the app keeps that, with a message that says what happened, also when the session is
        // left without a connection (where the simulation's chain switch would never settle)
        if (!(await isConnected(connector))) {
          throw new Error('The WalletConnect session has ended. Please connect your wallet again.');
        }
        const chainId = Number(toChainId(asset.blockchain));
        const { request } = await keepSessionAccounts(
          connector,
          () =>
            simulateContract(config, {
              abi: ERC20_ABI,
              chainId: chainId as any,
              address: asset.chainId as any,
              functionName: 'transfer',
              args: [to as any, parseUnits(amount.toString(), decimals)],
              connector,
            }),
          chainId,
        );

        return await keepSessionAccounts(connector, () => writeContract(config, request), chainId);
      }
    } catch (error) {
      // a chain switch inside the send that failed without a cancel (the wallet could not add the chain, or the session
      // does not allow the switch) is a failure, not a cancel the screens would end silently
      if (error instanceof UserRejectedRequestError) throw fromWalletAnswer(error);
      handleError(error);
    }
  }

  function handleError(error: unknown): never {
    // viem raises UserRejectedRequestError for a request the user rejected in the wallet, wagmi for a rejected session
    if (hasUserRejectedCode(error)) throw new UserRejectedError();

    throw new Error((error as BaseError).shortMessage || (error as Error).message || 'An unexpected error occurred.');
  }

  return useMemo(
    () => ({
      connect,
      signMessage,
      requestChangeToBlockchain,
      createTransaction,
      wallets,
    }),
    [wallets],
  );
}
