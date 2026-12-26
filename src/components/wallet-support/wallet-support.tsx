import type { JSX } from 'react';
import type { SupportPage, WalletSupportActions } from '../home/wallet/passkey-desk';
import SupportChat from './support-chat';
import SupportNew from './support-new';
import SupportOverview from './support-overview';
import type { SupportReads } from './support-reads';

// The support pages of the passkey wallet: /wallet/support (list), /wallet/support/new (new ticket, with the first
// e-mail address on the same page) and /wallet/support/ticket (chat). They run on the DFX API (the support exception of
// the wallet client rule, CONTRIBUTING.md), so they live outside the wallet folder; the wallet frames them with its page
// bar and Back, and shows them only over its own DFX session.
// This is the code the slot (components/home/wallet-support.tsx) loads apart. The slot gives the SDK's support state
// (SupportChatContextProvider) and has started the page's first reads already (`reads`), so the data never waits for
// this code; the chosen ticket stays in support-memory.ts.
export default function WalletSupportScreen({
  page,
  actions,
  reads,
}: {
  page: SupportPage;
  actions: WalletSupportActions;
  reads: SupportReads;
}): JSX.Element {
  if (page === 'support-new') return <SupportNew actions={actions} reads={reads} />;
  if (page === 'support-ticket') return <SupportChat actions={actions} reads={reads} />;
  return <SupportOverview actions={actions} reads={reads} />;
}
