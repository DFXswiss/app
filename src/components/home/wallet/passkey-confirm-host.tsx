import { lazy, Suspense, useEffect, useSyncExternalStore } from 'react';
import {
  cancelConfirmationPassword,
  currentConfirmationRequest,
  subscribeConfirmationRequest,
} from './passkey-confirm-request';
import { getOpenPasskey, sameSession, subscribeOpenPasskey } from './passkey-session';

// The one place of the password prompt of an e-mail account's payment confirmation (passkey-confirm-password.tsx): App
// mounts it once beside the router, so every payment the open wallet signs can ask for the password, a sale from /sell
// (tx-helper.hook.ts) as well as a send from the wallet itself, and the prompt never shows twice. The prompt and its
// package load only once a request is open: the main bundle keeps no wallet package (a request comes from the wallet
// client, which is loaded by then).
const PasskeyConfirmPassword = lazy(() => import('./passkey-confirm-password'));

/**
 * A confirmation prompt never outlives its session: a lock, a sign-out or another sign-in cancels the open request, and
 * the wallet package releases its payment. Answers the end of the subscription.
 */
export function cancelConfirmationOnSessionEnd(): () => void {
  let session = getOpenPasskey();
  if (!session) cancelConfirmationPassword();
  return subscribeOpenPasskey(() => {
    const next = getOpenPasskey();
    const ended = next === undefined || (session !== undefined && !sameSession(session, next));
    session = next;
    if (ended) cancelConfirmationPassword();
  });
}

export default function PasskeyConfirmHost(): JSX.Element | null {
  const request = useSyncExternalStore(subscribeConfirmationRequest, currentConfirmationRequest);
  useEffect(() => cancelConfirmationOnSessionEnd(), []);
  if (!request) return null;
  return (
    <Suspense fallback={null}>
      <PasskeyConfirmPassword />
    </Suspense>
  );
}
