import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { DFX_LINK_ACTIVE, DFX_LINK_INFO, dfxLinkNotice, type DfxLinkState } from './passkey-business';

// The link of the DFX account above the merged history: not linked (the notice, and for a wallet that was never linked
// when and what the link grants), being removed, removed, refused, or linked. It offers no button: the history grant
// happens once at the existing DFX login (linkDfxAccountAtLogin in passkey-desk's openDfx), never with a second login
// or a consent screen of its own.
export default function PasskeyDfxLink({ state }: { state?: DfxLinkState }): JSX.Element | null {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);

  if (state === undefined) return null;

  if (state === 'active') {
    return <p className="mt-[32px] text-left text-sm text-dfxGray-800">{t(DFX_LINK_ACTIVE)}</p>;
  }

  return (
    <div className="mt-[32px] grid gap-2 rounded-[12px] bg-dfxGray-300 px-4 py-3 text-left text-sm text-dfxBlue-800">
      <p role="status">{t(dfxLinkNotice(state) as string)}</p>
      {state === 'none' && <p>{t(DFX_LINK_INFO)}</p>}
    </div>
  );
}
