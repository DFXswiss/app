import type { KeyRing } from '@dfx.swiss/wallet';
import { useEffect, useSyncExternalStore } from 'react';
import { getOpenPasskey } from './passkey-session';
import { createWalletClient } from './wallet-client';

// Whether wallet-api has stored the EVM address of the open wallet. wallet-api shows only payments to an address it has
// stored, so the wallet shows its EVM address only once wallet-api's own list of the stored addresses, read after the
// registration in this session, holds exactly this address. Until then it waits, and after a failure it says so and
// offers Try again.
export type EvmRegistration = 'waiting' | 'confirmed' | 'failed';

interface RingRegistration {
  status: EvmRegistration;
  running: boolean;
  // The address registration of the sign-in (passkey-desk.tsx), until its answer was looked at once.
  signIn?: Promise<unknown>;
}

// One per key ring, shared by every desk in this tab: a desk mounts anew with its page, a new sign-in replaces the ring.
const registrations = new WeakMap<KeyRing, RingRegistration>();
const listeners = new Set<() => void>();

// Only the EVM address, so that a refused proof of another family does not keep it back.
const EVM_ONLY = { bitcoin: false, spark: false, evm: true };

function registrationOf(keys: KeyRing): RingRegistration {
  let registration = registrations.get(keys);
  if (!registration) {
    registration = { status: 'waiting', running: false };
    registrations.set(keys, registration);
  }
  return registration;
}

// Whether a list of addresses holds the EVM address this ring derives. Upper and lower case are only the checksum of an
// EVM address.
function holdsOwnAddress(keys: KeyRing, stored: unknown): boolean {
  const own = keys.evm(0).address.toLowerCase();
  return (
    Array.isArray(stored) &&
    stored.some(
      (item) => item?.chain === 'ethereum' && typeof item.address === 'string' && item.address.toLowerCase() === own,
    )
  );
}

// The registration of the sign-in: where wallet-api had EVM on at that time, it needs only the readback.
export function noteSignInSync(keys: KeyRing, signIn: Promise<unknown>): void {
  registrationOf(keys).signIn = signIn;
}

// Registers the EVM address of the open wallet, unless that is confirmed or under way. Each call builds a new client,
// and with it reads wallet-api's config anew: a client keeps the config it read first.
export function confirmEvmAddress(): void {
  const session = getOpenPasskey();
  const keys = session?.keys;
  if (!session || !keys) return;
  const registration = registrationOf(keys);
  if (registration.running || registration.status === 'confirmed') return;
  const signIn = registration.signIn;
  registration.signIn = undefined;
  registration.running = true;
  const settle = (status: EvmRegistration) => {
    registration.status = status;
    listeners.forEach((listener) => listener());
  };
  const confirm = async (): Promise<boolean> => {
    const client = createWalletClient();
    // The result of `syncAddresses` alone proves nothing: where wallet-api's answer to the registration names no address,
    // the package fills in the one it asked for. Only what wallet-api then lists counts.
    const isStored = async (synced: unknown): Promise<boolean> =>
      holdsOwnAddress(keys, synced) && holdsOwnAddress(keys, await client.storedAddresses(session));
    if (signIn && (await isStored(await signIn.catch(() => undefined)))) return true;
    return isStored(await client.syncAddresses(session, keys, EVM_ONLY));
  };
  settle('waiting');
  void confirm()
    .catch(() => false)
    .then((confirmed) => {
      registration.running = false;
      settle(confirmed ? 'confirmed' : 'failed');
    });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The registration of the EVM address of `keys`. It starts when wallet-api offers EVM (`offered`), also when it does so
// only after the sign-in, and again with each new offer or desk while it is not confirmed. A locked wallet has no address.
export function useEvmRegistration(keys: KeyRing | undefined, offered: boolean): EvmRegistration {
  useEffect(() => {
    if (offered) confirmEvmAddress();
  }, [offered, keys]);
  return useSyncExternalStore(subscribe, () => (keys ? registrationOf(keys).status : 'failed'));
}
