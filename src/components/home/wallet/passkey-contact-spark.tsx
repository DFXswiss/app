import type { WalletDestination } from '@dfx.swiss/core';
import { useRef, type JSX } from 'react';
import { PasskeySaveContact } from './passkey-contact-save';
import { contactKind } from './passkey-contacts-api';
import { usePasskeySpark } from './passkey-spark';

// "Save as contact" after a Lightning payment: only once wallet-api published the payment this view started (a payment
// of an earlier view, whose end the page may show first, is not the one of this address), and only for an address that
// can be paid again, never for an invoice or a payment link.
export default function PasskeySaveSparkContact({
  destination,
}: {
  destination: WalletDestination;
}): JSX.Element | null {
  const spark = usePasskeySpark();
  const own = useRef(false);
  const sending = spark?.status === 'open' ? spark.wallet.sending : undefined;
  if (sending?.stage === 'idle') own.current = true;
  if (!own.current || sending?.stage !== 'done' || sending.result.outcome !== 'published') return null;
  // `normalized` of a Lightning address is the URL that answers for it; the address itself is what a contact keeps.
  const address = destination.address ?? destination.normalized;
  return contactKind(destination.kind) ? <PasskeySaveContact address={address} /> : null;
}
