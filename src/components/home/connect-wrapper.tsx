import { lazy, Suspense, type ComponentProps, type JSX } from 'react';
import { useAppHandlingContext } from '../../contexts/app-handling.context';
import { useAppParams } from '../../hooks/app-params.hook';
import { useCustomerUser } from '../../hooks/customer-user.hook';
import { useLayoutContext } from '../../contexts/layout.context';
import { WalletType } from '../../contexts/wallet.context';
import { isInviteDelivered } from '../../util/invite-delivery';
import { isPendingInviteOn } from '../../util/invite-switches';
import { ConnectProps } from './connect-shared';
import PasskeyFrameNote from './passkey-frame-note';
import { WalletReferralSkeleton } from './wallet-referral-skeleton';
import { preloadWalletSupport, WalletSupport } from './wallet-support';
import { preloadWalletKyc, WalletKyc } from './wallet-kyc';
import {
  WalletBuyPreload,
  WalletSwap,
  walletSwapHeld,
  walletSwapPageCode,
  WalletTrade,
  walletTradeFits,
  walletTradeFrame,
  type WalletTradeKind,
} from './wallet-trade';
import type {
  SupportPage,
  WalletKycActions,
  WalletSupportActions,
  WalletSwapActions,
  WalletTradeEvm,
} from './wallet/passkey-desk';
import './passkey-fonts.css';
import './wallet-transfer.css';

const ConnectBitbox = lazy(() => import('./wallet/connect-bitbox'));
const ConnectCli = lazy(() => import('./wallet/connect-cli'));
const ConnectLedger = lazy(() => import('./wallet/connect-ledger'));
const ConnectMetaMask = lazy(() => import('./wallet/connect-metamask'));
const ConnectTrezor = lazy(() => import('./wallet/connect-trezor'));
const ConnectTaro = lazy(() => import('./wallet/connect-taro'));
const ConnectWalletConnect = lazy(() => import('./wallet/connect-wallet-connect'));
const ConnectMonero = lazy(() => import('./wallet/connect-monero'));
const ConnectPhantom = lazy(() => import('./wallet/connect-phantom'));
const ConnectTrustSol = lazy(() => import('./wallet/connect-trust-sol'));
const ConnectTrustTrx = lazy(() => import('./wallet/connect-trust-trx'));
const ConnectTronLinkTrx = lazy(() => import('./wallet/connect-tronlink-trx'));
const ConnectMail = lazy(() => import('./wallet/connect-mail'));
const ConnectAddress = lazy(() => import('./wallet/connect-address'));
const ConnectPasskey = lazy(() => import('./wallet/connect-passkey'));

// The DFX buy and sell forms of the passkey wallet's own pages, handed to the wallet from here, outside the wallet
// folder: they run on the DFX API (the buy and sell exception of the wallet client rule).
export function walletTrade(
  kind: WalletTradeKind,
  {
    blockchain,
    onDone,
    onBusy,
    onHolding,
    evm,
  }: {
    blockchain: string;
    onDone: () => void;
    onBusy: (busy: boolean) => void;
    onHolding: (holding: boolean) => void;
    evm?: WalletTradeEvm;
  },
): JSX.Element {
  return (
    <WalletTrade kind={kind} blockchain={blockchain} onDone={onDone} onBusy={onBusy} onHolding={onHolding} evm={evm} />
  );
}

// The swap of the passkey wallet's own page /wallet/swap, handed to the wallet from here with the trade forms, whose
// design and code boundary it shares (wallet-trade.tsx).
export function walletSwap(actions: WalletSwapActions): JSX.Element {
  return <WalletSwap {...actions} />;
}

// Its code, requested by the wallet as soon as the page is shown and has a pair, beside its DFX sign-in. A failed
// request is not reported here: the slot requests the code again when it renders.
export function walletSwapCode(): void {
  walletSwapPageCode.load().catch(() => undefined);
}

// The support pages of the passkey wallet, handed to the wallet from here, outside the wallet folder: they run on the
// DFX API (the support exception of the wallet client rule).
export function walletSupport(page: SupportPage, actions: WalletSupportActions): JSX.Element {
  return <WalletSupport page={page} actions={actions} />;
}

// Their code, requested by the wallet as soon as a support page is shown, beside its DFX sign-in. A failed request is
// not reported here and is forgotten (preloadWalletSupport): the slot (WalletSupport) then requests the code again when
// it renders. When the slot's own load fails, the slot shows that failure inside the wallet's page with Try again,
// which builds a new lazy component and so requests the code again; the next support page does the same.
export function walletSupportCode(): void {
  preloadWalletSupport().catch(() => undefined);
}

// The referral link and invitations of the passkey wallet's own page /wallet/referral, handed to the wallet from here
// for the same reason: they are data of the DFX account on the DFX API.
const WalletReferral = lazy(() => import('./wallet-referral'));

export function walletReferral(): JSX.Element {
  return (
    <Suspense fallback={<WalletReferralSkeleton />}>
      <WalletReferral />
    </Suspense>
  );
}

// The KYC flow of the passkey wallet's own page /wallet/kyc, handed to the wallet from here for the same reason: it runs
// on the DFX API (the KYC exception of the wallet client rule).
export function walletKyc({ returnTo, onDone }: WalletKycActions): JSX.Element {
  return <WalletKyc returnTo={returnTo} onDone={onDone} />;
}

// Its code, requested by the wallet as soon as its KYC page is shown, beside its DFX sign-in. A failed request is not
// reported here and is forgotten (preloadWalletKyc): the slot then requests the code again when it renders.
export function walletKycCode(): void {
  preloadWalletKyc().catch(() => undefined);
}

// The passkey wallet with the KYC level of the DFX account the app holds at this moment, which its settings only show. It
// is read here, outside the wallet folder, from the user already loaded for the session: nothing is requested for it.
function PasskeyWithAccount(props: ComponentProps<typeof ConnectPasskey>): JSX.Element {
  const { user } = useCustomerUser();
  return <ConnectPasskey {...props} kycLevel={user?.kyc.level} />;
}

export function ConnectWrapper(props: ConnectProps): JSX.Element {
  const { isEmbedded, invitePending } = useAppHandlingContext();
  const { scrollRef } = useLayoutContext();
  // Read here, outside the wallet folder: the passkey wallet gets whether an invitation is still due, and the invitation
  // itself only to put it in a link to another browser. While the DFX API keeps the invite (its switch pendingInvite), it is
  // due while the API reports it as pending; otherwise while no passkey sign-in of this browser has carried it.
  const { invite } = useAppParams();
  const invitation = isPendingInviteOn() ? Boolean(invitePending) : Boolean(invite && !isInviteDelivered(invite));
  // Whether this page came with an invitation, for the automatic start of the passkey sign-in on /wallet. While the DFX
  // API keeps the invite, `invite` is the one of this visit's link, before the API reports it as pending; otherwise it
  // stays stored on this device after it was carried, so only one that is still due counts.
  const invited = invitation || (isPendingInviteOn() && Boolean(invite));

  switch (props.wallet) {
    case WalletType.META_MASK:
      return <ConnectMetaMask {...props} />;

    case WalletType.LEDGER_BTC:
    case WalletType.LEDGER_ETH:
      return <ConnectLedger {...props} wallet={props.wallet} />;

    case WalletType.BITBOX_BTC:
    case WalletType.BITBOX_ETH:
      return <ConnectBitbox {...props} wallet={props.wallet} />;

    case WalletType.TREZOR_BTC:
    case WalletType.TREZOR_ETH:
      return <ConnectTrezor {...props} wallet={props.wallet} />;

    case WalletType.CLI_ETH:
    case WalletType.CLI_BTC:
    case WalletType.CLI_SPARK:
    case WalletType.CLI_ARK:
    case WalletType.CLI_LN:
    case WalletType.CLI_FIRO:
    case WalletType.CLI_XMR:
    case WalletType.CLI_ZANO:
    case WalletType.CLI_ICP:
    case WalletType.CLI_ADA:
    case WalletType.CLI_SOL:
    case WalletType.CLI_TRX:
      return <ConnectCli {...props} />;

    case WalletType.DFX_TARO:
      return <ConnectTaro {...props} />;

    case WalletType.WALLET_CONNECT:
      return <ConnectWalletConnect {...props} />;

    case WalletType.CAKE:
    case WalletType.MONERO:
      return <ConnectMonero {...props} wallet={props.wallet} />;

    case WalletType.PHANTOM_SOL:
      return <ConnectPhantom {...props} />;

    case WalletType.TRUST_SOL:
      return <ConnectTrustSol {...props} />;

    case WalletType.TRUST_TRX:
      return <ConnectTrustTrx {...props} />;

    case WalletType.TRONLINK_TRX:
      return <ConnectTronLinkTrx {...props} />;

    case WalletType.MAIL:
      return <ConnectMail {...props} />;

    case WalletType.ADDRESS:
      return <ConnectAddress {...props} />;

    case WalletType.PASSKEY:
      if (isEmbedded) return <PasskeyFrameNote invite={invite} />;
      return (
        <>
          {/* The code of the wallet's own bank purchase loads with the desk on /wallet/buy, not after its gates. */}
          <WalletBuyPreload />
          <PasskeyWithAccount
            {...props}
            scrollRef={scrollRef}
            invitation={invitation}
            invite={invite}
            invited={invited}
            trade={walletTrade}
            tradeFrame={walletTradeFrame}
            fitsTrade={walletTradeFits}
            swap={walletSwap}
            heldSwap={walletSwapHeld}
            swapCode={walletSwapCode}
            referral={walletReferral}
            support={walletSupport}
            supportCode={walletSupportCode}
            kyc={walletKyc}
            kycCode={walletKycCode}
          />
        </>
      );
  }
}
