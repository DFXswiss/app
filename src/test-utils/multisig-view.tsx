import { useEffect, useState, type ComponentProps, type JSX } from 'react';
import type { KeyRing } from '@dfx.swiss/wallet';
import { jest } from '@jest/globals';
import { act, fireEvent, screen } from '@testing-library/react';
import PasskeyHardwareMultisig from '../components/home/wallet/passkey-hardware-multisig';
import type { OwnKeys } from '../components/home/wallet/passkey-hardware-multisig-account';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import { accountView } from './multisig';
import type { KeySet } from '../components/home/wallet/passkey-hardware-multisig-api';

// The own-key views in the page of the wallet, for the unit tests of their steps.

type Props = ComponentProps<typeof PasskeyHardwareMultisig>;
type ViewProps = Omit<Props, 'onEnded'> & Partial<Props>;

export const openSession = (keys?: KeyRing): OpenPasskey => ({
  token: 'token',
  credentialId: 'AQID',
  bitcoinNetwork: 'mainnet',
  ...(keys && { keys }),
});

export function ownKeys(wallets: KeySet[], patch: Partial<OwnKeys> = {}): OwnKeys {
  return {
    offered: true,
    wallets,
    changed: [],
    failed: false,
    load: jest.fn(async () => accountView(wallets)),
    loadUntilAnswered: jest.fn(),
    ...patch,
  };
}

export function OwnKeysPage(props: ViewProps): JSX.Element {
  // The visitor comes from the page of DFX Ultra: it is open, with the focus on its title, before a view of own keys is.
  const [opened, setOpened] = useState(false);
  useEffect(() => setOpened(true), []);
  return (
    <PasskeyWalletPage title="DFX Ultra" onBack={jest.fn()}>
      {opened && <PasskeyHardwareMultisig onEnded={jest.fn()} {...props} />}
    </PasskeyWalletPage>
  );
}

/** How many fake timers still wait. Jest counts a microtask React's `act` leaves behind as one, so those run first. */
export function waitingTimers(): number {
  jest.advanceTimersByTime(0);
  return jest.getTimerCount();
}

/** Clicks a button and waits for what it started. */
export async function click(name: string | RegExp): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}
