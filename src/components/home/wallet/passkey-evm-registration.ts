import type { KeyRing } from '@dfx.swiss/wallet';
import { useEffect, useSyncExternalStore } from 'react';
import { getOpenPasskey, type OpenPasskey } from './passkey-session';
import { createWalletClient } from './wallet-client';

// Whether wallet-api has stored the EVM address of the open wallet. wallet-api shows only payments to an address it has
// stored, so the wallet shows its EVM address only once wallet-api's own list of the stored addresses, read after the
// registration in this session, holds exactly this address. Until then it waits, and after a failure it says so and
// offers Try again.
export type EvmRegistration = 'waiting' | 'confirmed' | 'failed';

// Reads wallet-api's config anew and applies what it offers of EVM to the desk, on screen before it resolves. It never
// rejects: a config that fails or is malformed takes EVM off that desk.
export type EvmOfferReader = (session: OpenPasskey) => Promise<void>;

interface RingRegistration {
  status: EvmRegistration;
  running: boolean;
  // wallet-api's last answer did not offer EVM: with its next offer the registration starts again by itself.
  withdrawn: boolean;
  // The address registration of the sign-in (passkey-desk.tsx), until its answer was looked at once.
  signIn?: Promise<unknown>;
}

// One per key ring, shared by every desk in this tab: a desk mounts anew with its page, a new sign-in replaces the ring.
const registrations = new WeakMap<KeyRing, RingRegistration>();
const listeners = new Set<() => void>();
// One per mounted desk.
const offerReaders = new Set<EvmOfferReader>();

// Only the EVM address, so that a refused proof of another family does not keep it back.
const EVM_ONLY = { bitcoin: false, spark: false, evm: true };

function registrationOf(keys: KeyRing): RingRegistration {
  let registration = registrations.get(keys);
  if (!registration) {
    registration = { status: 'waiting', running: false, withdrawn: false };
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

// Registers the address and reads it back; `signIn` is the registration of the sign-in, where it was not looked at yet.
async function register(session: OpenPasskey, keys: KeyRing, signIn?: Promise<unknown>): Promise<boolean> {
  const client = createWalletClient();
  // The result of `syncAddresses` alone proves nothing: where wallet-api's answer to the registration names no address,
  // the package fills in the one it asked for. Only what wallet-api then lists counts.
  const isStored = async (synced: unknown): Promise<boolean> =>
    holdsOwnAddress(keys, synced) && holdsOwnAddress(keys, await client.storedAddresses(session));
  if (signIn && (await isStored(await signIn.catch(() => undefined)))) return true;
  return isStored(await client.syncAddresses(session, keys, EVM_ONLY));
}

// Brings every mounted desk to wallet-api's newest offer, also one that mounts meanwhile. Resolves with whether there was
// a desk at all. Two desks are never mounted at once: every wallet page is the one desk of src/screens/home.screen.tsx,
// which opens no wallet in the widget or the library. So each desk keeps its own offer.
async function renewOffers(session: OpenPasskey): Promise<boolean> {
  const asked = new Set<EvmOfferReader>();
  const open = () => [...offerReaders].filter((reader) => !asked.has(reader));
  for (let readers = open(); readers.length > 0; readers = open()) {
    readers.forEach((reader) => asked.add(reader));
    await Promise.all(readers.map((reader) => reader(session)));
  }
  return asked.size > 0;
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
  registration.withdrawn = false;
  const settle = (status: EvmRegistration) => {
    registration.status = status;
    listeners.forEach((listener) => listener());
  };
  const confirm = async (): Promise<EvmRegistration> => {
    const stored = await register(session, keys, signIn).catch(() => false);
    // wallet-api may have switched a network or the family off since the desk read its config, and `syncAddresses` names
    // only addresses, not the config it read. So the offer is read after the registration and is on screen before its
    // result: an address shows only with the networks of this answer. Without a desk nothing took the offer, so the next
    // one starts again.
    if (!(await renewOffers(session))) return 'waiting';
    return stored ? 'confirmed' : 'failed';
  };
  settle('waiting');
  void confirm().then((status) => {
    registration.running = false;
    settle(status);
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The registration of the EVM address of `keys`. `offered` is whether wallet-api offers EVM, undefined before its config
// answered. The registration starts by itself with the first offer and with an offer after wallet-api had EVM off; after
// a failure only Try again repeats it, not each desk that mounts. A locked wallet has no address. `readOffer` stays the
// same function as long as the desk is mounted.
export function useEvmRegistration(
  keys: KeyRing | undefined,
  offered: boolean | undefined,
  readOffer: EvmOfferReader,
): EvmRegistration {
  useEffect(() => {
    offerReaders.add(readOffer);
    return () => {
      offerReaders.delete(readOffer);
    };
  }, [readOffer]);
  useEffect(() => {
    if (!keys || offered === undefined) return;
    const registration = registrationOf(keys);
    const renewed = registration.withdrawn;
    // The offer ends the interruption, also while a registration runs: that one then answers for the renewed offer.
    registration.withdrawn = !offered;
    if (offered && (registration.status === 'waiting' || renewed)) confirmEvmAddress();
  }, [offered, keys]);
  return useSyncExternalStore(subscribe, () => (keys ? registrationOf(keys).status : 'failed'));
}
