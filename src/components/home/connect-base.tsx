import { Blockchain, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { useEffect, useRef, useState } from 'react';
import { WalletSwitchError } from 'src/util/wallet-switch-error';
import { BitcoinAddressType } from '../../config/key-path';
import { WalletBlockchains, WalletType, supportsBlockchain, useWalletContext } from '../../contexts/wallet.context';
import { AbortError } from '../../util/abort-error';
import { Account, ConnectContentProps, ConnectProps } from './connect-shared';
import { InstallHint } from './install-hint';
import { SignHint } from './sign-hint';

interface Props extends ConnectProps {
  isSupported: () => boolean | Promise<boolean>;
  fallback?: WalletType;
  getAccount: (wallet: WalletType, blockchain: Blockchain, isReconnect: boolean) => Promise<Account>;
  signMessage: (
    msg: string,
    address: string,
    blockchain: Blockchain,
    accountIndex?: number,
    index?: number,
    type?: BitcoinAddressType,
  ) => Promise<string>;
  renderContent: (props: ConnectContentProps) => JSX.Element;
  autoConnect?: boolean;
}

export function ConnectBase({
  rootRef,
  wallet,
  blockchain,
  isConnect,
  isSupported,
  fallback,
  getAccount,
  signMessage,
  renderContent,
  onLogin,
  onCancel,
  onSwitch,
  autoConnect,
}: Props): JSX.Element {
  const { login, setSession, switchBlockchain, activeWallet } = useWalletContext();
  const { logout, isLoggedIn } = useSessionContext();
  const { session } = useAuthContext();

  const [isLoading, setIsLoading] = useState(true);
  const [showInstallHint, setShowInstallHint] = useState(false);
  const [showSignHint, setShowSignHint] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string>();

  const isMounted = useRef(true);
  // SEC-275: set once a sign-in of this connect step logged out a live session; a retry after a failed sign-in finds no
  // session any more and still replaces it, until a sign-in succeeds
  const replacedSession = useRef(false);

  useEffect(() => {
    isMounted.current = true;
    init();

    return () => {
      isMounted.current = false;
    };
  }, []);

  async function init() {
    let supported = false;
    try {
      supported = await isSupported();
    } catch {
      supported = false;
    }

    if (!isMounted.current) return;

    if (!supported && fallback) onSwitch(fallback);

    setShowInstallHint(!supported);
    setIsLoading(false);

    if (autoConnect && supported) connect();
  }

  async function connect(chain?: Blockchain) {
    setIsConnecting(true);
    setConnectError(undefined);

    let usedChain = chain ?? blockchain;
    if (!usedChain || !supportsBlockchain(wallet, usedChain)) usedChain = WalletBlockchains[wallet]?.[0];

    if (!usedChain) throw new Error('No blockchain');

    await getAccount(wallet, usedChain, activeWallet === wallet)
      .then((a) => (isMounted.current ? doLogin({ ...a, blockchain: usedChain }) : undefined))
      .then(() => {
        // the replacement ends with the sign-in that succeeded: a later one in this step replaces nothing it did not see
        replacedSession.current = false;
        if (isMounted.current) onLogin();
      })
      .catch((e) => {
        if (!isMounted.current) return;

        setIsConnecting(false);

        if (e instanceof AbortError) {
          onCancel();
        } else if (e instanceof WalletSwitchError) {
          onSwitch(e.wallet);
          return getAccount(e.wallet, usedChain, activeWallet === e.wallet);
        } else {
          setConnectError(e.message);
        }
      });
  }

  async function doLogin(account: Account & { blockchain: Blockchain }) {
    const isSwitchingBlockchain =
      activeWallet === wallet &&
      'address' in account &&
      account.address.toLowerCase() === session?.address?.toLowerCase() &&
      !isConnect;

    if (isSwitchingBlockchain) {
      return switchBlockchain(account.blockchain);
    }

    // SEC-275: a sign-in that logs out a live session and signs in at once carries only what this page load's own link
    // brought, never what an earlier visit or the identity of that session stored. An expired session has ended its
    // invitation already (app-handling.context.tsx), so a sign-in after it replaces nothing. A retry of a sign-in that
    // logged out a live session still replaces it: it sends this page load's own values, never stored ones.
    if (!isConnect && isLoggedIn) replacedSession.current = true;
    const replacesSession = replacedSession.current;
    if (!isConnect) {
      await logout();
    }

    if ('session' in account) {
      return setSession(account.session, wallet, account.blockchain);
    }

    return login(
      wallet,
      account.address,
      account.blockchain,
      (a, m) =>
        account.signature
          ? Promise.resolve(account.signature)
          : onSignMessage(a, account.blockchain, m, account.accountIndex, account.index, account.type),
      account.key,
      account.signInfo,
      replacesSession,
    );
  }

  async function onSignMessage(
    address: string,
    blockchain: Blockchain,
    message: string,
    accountIndex?: number,
    index?: number,
    addressType?: BitcoinAddressType,
  ): Promise<string> {
    if (isMounted.current) setShowSignHint(true);

    return signMessage(message, address, blockchain, accountIndex, index, addressType).finally(() => {
      if (isMounted.current) setShowSignHint(false);
    });
  }

  const contentOverride = isLoading ? (
    <StyledLoadingSpinner size={SpinnerSize.LG} />
  ) : showInstallHint ? (
    <InstallHint type={wallet} onConfirm={onCancel} />
  ) : showSignHint ? (
    <SignHint />
  ) : undefined;

  return (
    <>
      {contentOverride}
      <span className={'w-full flex flex-col items-center' + (contentOverride ? ' hidden' : '')}>
        {renderContent({ rootRef, back: onCancel, connect, isConnecting, error: connectError, onSwitch })}
      </span>
    </>
  );
}
