import { useState } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  DFX_LINK_ACTION,
  DFX_LINK_ACTIVE,
  DFX_LINK_BUSY,
  DFX_LINK_FAILED,
  DFX_LINK_GRANT,
  dfxLinkGrantable,
  dfxLinkNotice,
  type BusinessHistoryClient,
  type DfxLinkState,
} from './passkey-business';
import { usePasskeyDfxAccount } from './passkey-dfx-account';
import { getOpenPasskey } from './passkey-session';

// The link of the DFX account above the merged history: not linked (the notice, what the link grants and its button),
// linked, being removed, and a link that failed. The button is the grant at the existing DFX login: it signs in to DFX
// with this wallet (usePasskeyDfxAccount), asks the DFX API for the read-only history credential and hands only that
// credential to wallet-api (saveDfxLink of useWalletApi, PUT wallet/dfx-link), which stores it sealed for its sync
// service. No seed, key, password or session token goes with it. `onLinked` gets the state wallet-api answered.
export default function PasskeyDfxLink({
  state,
  client,
  onLinked,
}: {
  state?: DfxLinkState;
  client: BusinessHistoryClient;
  onLinked: (state: DfxLinkState) => void;
}): JSX.Element | null {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const dfxAccount = usePasskeyDfxAccount();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function link(): Promise<void> {
    const session = getOpenPasskey();
    // The button shows only with the call (`grantable` below).
    const save = client.saveDfxLink as NonNullable<BusinessHistoryClient['saveDfxLink']>;
    if (!session?.keys) return;
    setBusy(true);
    setFailed(false);
    try {
      const credential = await dfxAccount.grantHistory(session.keys);
      let linked: DfxLinkState;
      try {
        linked = (await save({ credential })).state;
      } catch (error) {
        // A link that is already active (another device linked it meanwhile) is the outcome the user asked for.
        if ((error as { code?: unknown } | null)?.code !== 'DfxLinkActive') throw error;
        linked = 'active';
      }
      onLinked(linked);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (state === undefined) return null;

  if (state === 'active') {
    return <p className="mt-[32px] text-left text-sm text-dfxGray-800">{t(DFX_LINK_ACTIVE)}</p>;
  }

  const notice = dfxLinkNotice(state) as string;
  const grantable = dfxLinkGrantable(state) && client.saveDfxLink !== undefined && !!getOpenPasskey()?.keys;
  return (
    <div className="mt-[32px] grid gap-2 rounded-[12px] bg-dfxGray-300 px-4 py-3 text-left text-sm text-dfxBlue-800">
      <p role="status">{t(notice)}</p>
      {grantable && (
        <>
          <p>{t(DFX_LINK_GRANT)}</p>
          <button
            type="button"
            className="flex min-h-[48px] w-full items-center justify-center rounded-[12px] border border-dfxBlue-800 px-3 text-[15px] font-semibold focus-visible:outline focus-visible:outline-2"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={() => void link()}
          >
            {t(busy ? DFX_LINK_BUSY : DFX_LINK_ACTION)}
          </button>
          {failed && (
            <p role="alert" className="text-dfxRedBlue-400">
              {t(DFX_LINK_FAILED)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
