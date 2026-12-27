import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { usePasskeyDfxAccount } from './passkey-dfx-account';
import { PASSKEY_CREATE } from './passkey-host';
import { importPaymentInFlight } from './passkey-imports-sheet';
import { PasskeyFlowButton, PasskeyFlowFrame, PasskeyFlowNotice, PasskeyMiniCard } from './passkey-login-frame';
import { getDeskSend, getOpenPasskey } from './passkey-session';

// What /wallet/new (switch walletNewEntry) found on this device before the customer created anything: the wallet of
// this tab is open, its last synced state shows read-only (offline view), or a reload brought back a password wallet
// that waits for its password. A new wallet never replaces it without the customer's own confirmation.
export type NewEntryExisting = 'open' | 'offline' | 'locked';

export const NEW_ENTRY_OPEN_HEADING = 'Your wallet is open on this device';
export const NEW_ENTRY_KEPT_HEADING = 'There is already a wallet on this device';
export const NEW_ENTRY_BODY = 'You can open this wallet, or create a new wallet instead.';
export const NEW_ENTRY_OPEN = 'Open my wallet';
export const NEW_ENTRY_CONFIRM_HEADING = 'Sign out of this wallet first';
export const NEW_ENTRY_CONFIRM_BODY =
  'To create a new wallet, the wallet on this device is signed out first. It is not deleted: you open it again with its passkey or password, and its 12 recovery words stay under Settings → Export.';
export const NEW_ENTRY_CONFIRM = 'Sign out and create a new wallet';
export const NEW_ENTRY_PAYMENT_RUNNING =
  'A payment of this wallet is still being sent. Wait until it is done, then try again.';

interface PasskeyNewEntryProps {
  existing: NewEntryExisting;
  // The way back at the top left of the question (CONTRIBUTING.md, "Navigation: the way back"): Back to DFX, as on the
  // login card of the wallet; nothing is signed out.
  back?: { label: string; onClick: () => void };
  // Opens the wallet that is there (the login of /wallet): nothing is signed out and nothing is sent.
  onOpen: () => void;
  // The customer confirmed: the wallet of this device is signed out (as Sign out of its settings does), then the
  // welcome step of the new wallet shows. Not called while a payment of the open wallet is still being sent.
  onSignOut: () => void;
}

// The question of /wallet/new while a wallet is already there. Create a new wallet first asks for a confirmation that
// names what happens to the wallet of this device; only Sign out and create a new wallet signs it out. Cancel and Back
// return to the question; Open my wallet leaves for that wallet.
export default function PasskeyNewEntry({
  existing,
  back: leave,
  onOpen,
  onSignOut,
}: PasskeyNewEntryProps): JSX.Element {
  const { translate } = useSettingsContext();
  // The DFX account session this wallet opened ends with it, as with Sign out of the settings; a DFX session of
  // another login (mail, another wallet) stays (disconnect acts only on the passkey wallet's own session).
  const dfxAccount = usePasskeyDfxAccount();
  const t = (key: string) => translate('screens/home', key);
  const [confirming, setConfirming] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Each step replaces the one before; focus moves to its heading so a screen reader announces it.
  useEffect(() => {
    (headingRef.current as HTMLHeadingElement).focus();
  }, [confirming]);

  function back(): void {
    setBlocked(false);
    setConfirming(false);
  }

  // A payment of the open wallet that is being signed or sent still holds its keys (as for "Use another passkey" of
  // the desk): nothing is signed out until it is done.
  function signOut(): void {
    if (existing === 'open' && (getDeskSend()?.operation || importPaymentInFlight(getOpenPasskey()))) {
      setBlocked(true);
      return;
    }
    setBlocked(false);
    onSignOut();
    dfxAccount.disconnect().catch(() => undefined);
  }

  const heading = (text: string) => (
    <h2
      ref={headingRef}
      tabIndex={-1}
      className="text-center text-lg font-bold leading-[1.3] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2"
    >
      {t(text)}
    </h2>
  );

  if (confirming) {
    return (
      <PasskeyFlowFrame
        variant="start"
        back={{ label: translate('general/actions', 'Back'), onClick: back }}
        actions={
          <>
            <PasskeyFlowButton tone="primary" label={t(NEW_ENTRY_CONFIRM)} onClick={signOut} />
            <PasskeyFlowButton tone="secondary" label={translate('general/actions', 'Cancel')} onClick={back} />
          </>
        }
      >
        <div data-testid="passkey-new-entry-confirm" className="contents">
          {heading(NEW_ENTRY_CONFIRM_HEADING)}
          <p className="text-left text-base leading-[1.5] text-dfxGray-800">{t(NEW_ENTRY_CONFIRM_BODY)}</p>
          {blocked ? <PasskeyFlowNotice tone="danger" body={t(NEW_ENTRY_PAYMENT_RUNNING)} /> : null}
        </div>
      </PasskeyFlowFrame>
    );
  }

  return (
    <PasskeyFlowFrame
      variant="start"
      back={leave}
      actions={
        <>
          <PasskeyFlowButton tone="primary" icon label={t(NEW_ENTRY_OPEN)} onClick={onOpen} />
          <PasskeyFlowButton tone="secondary" label={t(PASSKEY_CREATE)} onClick={() => setConfirming(true)} />
        </>
      }
    >
      <PasskeyMiniCard
        testId="passkey-new-entry-card"
        idPrefix="dfxnewentry"
        walletLabel={translate('screens/home', 'Wallet')}
        name=""
      />
      {heading(existing === 'open' ? NEW_ENTRY_OPEN_HEADING : NEW_ENTRY_KEPT_HEADING)}
      <p className="text-center text-base leading-[1.5] text-dfxGray-800">{t(NEW_ENTRY_BODY)}</p>
    </PasskeyFlowFrame>
  );
}
