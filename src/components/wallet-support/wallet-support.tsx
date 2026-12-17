import { SupportChatContextProvider } from '@dfx.swiss/react';
import type { JSX } from 'react';
import type { SupportPage, WalletSupportActions } from '../home/wallet/passkey-desk';
import SupportChat from './support-chat';
import SupportNew from './support-new';
import SupportOverview from './support-overview';

// The support pages of the passkey wallet: /wallet/support (list), /wallet/support/new (new ticket, with the first
// e-mail address on the same page) and /wallet/support/ticket (chat). They run on the DFX API (the support exception of
// the wallet client rule, CONTRIBUTING.md), so they live outside the wallet folder; the wallet frames them with its page
// bar and Back, and shows them only over its own DFX session.
// The SDK's support state (useSupportChatContext) exists only inside its provider, as App.tsx gives it to the main app's
// support routes. The wallet mounts each support page afresh (its page is keyed by the route), so each page gets its
// own provider and loads what it shows itself; the chosen ticket stays in support-memory.ts.
export default function WalletSupportScreen({
  page,
  actions,
}: {
  page: SupportPage;
  actions: WalletSupportActions;
}): JSX.Element {
  return (
    <SupportChatContextProvider>
      <SupportPageContent page={page} actions={actions} />
    </SupportChatContextProvider>
  );
}

function SupportPageContent({ page, actions }: { page: SupportPage; actions: WalletSupportActions }): JSX.Element {
  if (page === 'support-new') return <SupportNew actions={actions} />;
  if (page === 'support-ticket') return <SupportChat actions={actions} />;
  return <SupportOverview actions={actions} />;
}
