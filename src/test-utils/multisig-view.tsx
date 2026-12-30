import type { ComponentProps, JSX } from 'react';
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

type ViewProps = ComponentProps<typeof PasskeyHardwareMultisig>;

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
    unresolved: null,
    failed: false,
    load: jest.fn(async () => accountView(wallets)),
    ...patch,
  };
}

export function OwnKeysPage(props: ViewProps): JSX.Element {
  return (
    <PasskeyWalletPage title="DFX Ultra" onBack={jest.fn()}>
      <PasskeyHardwareMultisig {...props} />
    </PasskeyWalletPage>
  );
}

/** Clicks a button and waits for what it started. */
export async function click(name: string | RegExp): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}
