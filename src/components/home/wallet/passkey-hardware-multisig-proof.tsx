import type { WalletUltraDescriptorChallenge, WalletUltraDescriptorProof } from '@dfx.swiss/core';
import { signMultisigKeyProof, type KeyRing, type MultisigWallet } from '@dfx.swiss/wallet';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { PASSKEY_ERROR_SECOND_PROOF } from './passkey-error-text';
import type { OpenPasskey } from './passkey-session';
import { createWalletClient } from './wallet-client';
import type { MultisigDeviceKey } from '../../../hardware/multisig-transport';
import { coded, errorCode, secondSignerText } from './passkey-hardware-multisig-api';
import { type MultisigDevice, useMultisigRun, useViewDevice } from './passkey-hardware-multisig-device';
import {
  AlertLine,
  DeviceButton,
  DeviceLine,
  HARDWARE_PRIMARY,
  HARDWARE_TEXT,
} from './passkey-hardware-multisig-parts';

export const PROOF_WHY =
  'Confirm the wallet with one of its keys, so this account can send from it. Until then it shows its balance, its history and its receive address only.';
export const PROOF_WITH_WALLET = 'Confirm with this wallet';
export const PROOF_WITH_BITBOX = 'Confirm with a BitBox02';

interface MultisigProofProps {
  session: OpenPasskey;
  wallet: MultisigWallet;
  // The key of the open wallet, whether it is one of the three or not.
  walletKey: MultisigDeviceKey | undefined;
  device: MultisigDevice;
  unsupported: string | undefined;
  // Asks for the proof by itself when it opens: with the key of this wallet, else with the BitBox02 that is connected.
  auto?: boolean;
  // The key set is bound to this account, also when this view was left while its proof was on its way.
  onStored: (id: string) => void;
  // The same, while this view still shows: what comes after it.
  onBound?: (id: string) => void;
}

// The proof that binds a key set to this wallet account: one of its keys signs a request of wallet-api. For a key set
// another account has bound wallet-api asks for a second key, and the first signature stays with its request until then.
export default function PasskeyHardwareMultisigProof({
  session,
  wallet,
  walletKey,
  device,
  unsupported,
  auto = false,
  onStored,
  onBound,
}: MultisigProofProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const network = session.bitcoinNetwork;
  // An account holds at most five open requests: one a key did not sign yet is used again.
  const challenge = useRef<WalletUltraDescriptorChallenge | undefined>(undefined);
  const [first, setFirst] = useState<WalletUltraDescriptorProof>();
  const { busy, alert, run } = useMultisigRun(network, first && secondSignerText);
  // A fresh account view can end this proof too: the wallet is confirmed, or gone from the account.
  useViewDevice(device);
  const holdsWalletKey = walletKey !== undefined && wallet.position(walletKey) >= 0;
  const withWallet = holdsWalletKey && first?.fingerprint !== walletKey.fingerprint;

  async function bind(
    check: () => void,
    sign: (message: string) => WalletUltraDescriptorProof | Promise<WalletUltraDescriptorProof>,
  ): Promise<void> {
    const client = createWalletClient();
    challenge.current ??= await client.ultraChallenge(session, wallet.descriptor);
    check();
    const { challengeId, message } = challenge.current;
    const proof = await sign(message);
    check();
    try {
      const { id } = await client.ultraRegister(session, wallet.descriptor, {
        challengeId,
        proofs: first ? [first, proof] : [proof],
      });
      onStored(id);
      check();
      onBound?.(id);
    } catch (error) {
      const code = errorCode(error);
      if (code === 'SecondProofRequired') setFirst(proof);
      if (code === 'ProofInvalid') {
        challenge.current = undefined;
        setFirst(undefined);
      }
      throw error;
    }
  }

  const askWallet = () =>
    run((check) => bind(check, (message) => signMultisigKeyProof(session.keys as KeyRing, wallet, message)));

  const askDevice = () =>
    run(async (check) => {
      // Connected first, by the click that asked for it: the browser opens its device window only then.
      await device.connect(network);
      check();
      const { fingerprint } = await device.member(wallet);
      if (fingerprint === first?.fingerprint) {
        await device.close();
        throw coded('multisig-already-signed');
      }
      await device.ask((signer) => signer.register(wallet));
      check();
      await bind(check, async (message) => {
        const proof = await device.ask((signer) => signer.signKeyProof(wallet, message));
        await device.close();
        return proof;
      });
    });

  useEffect(() => {
    if (!auto) return;
    if (holdsWalletKey) void askWallet();
    else if (device.connected) void askDevice();
  }, []);

  return (
    <section aria-label={t('Confirm this wallet')} className="mt-4" data-testid="multisig-proof">
      <p className={HARDWARE_TEXT}>{t(first ? PASSKEY_ERROR_SECOND_PROOF : PROOF_WHY)}</p>
      <AlertLine text={alert === PASSKEY_ERROR_SECOND_PROOF ? undefined : alert} />
      <DeviceLine device={device} />
      {withWallet && (
        <button type="button" className={`${HARDWARE_PRIMARY} mt-4`} disabled={busy} onClick={() => void askWallet()}>
          {t(PROOF_WITH_WALLET)}
        </button>
      )}
      <DeviceButton
        label={PROOF_WITH_BITBOX}
        unsupported={unsupported}
        disabled={busy}
        secondary={withWallet}
        onClick={() => void askDevice()}
      />
    </section>
  );
}
