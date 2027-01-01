import type { WalletUltraDescriptorChallenge, WalletUltraDescriptorProof } from '@dfx.swiss/core';
import { signMultisigKeyProof, type KeyRing, type MultisigWallet } from '@dfx.swiss/wallet';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { PASSKEY_ERROR_PROOF_INVALID, PASSKEY_ERROR_SECOND_PROOF } from './passkey-error-text';
import type { OpenPasskey } from './passkey-session';
import { createWalletClient } from './wallet-client';
import type { MultisigDeviceKey } from '../../../hardware/multisig-transport';
import { registerKeySet } from './passkey-hardware-multisig-account';
import { atEnd, coded, errorCode, isOver, secondSignerText } from './passkey-hardware-multisig-api';
import { type MultisigDevice, useMultisigRun, useViewDevice } from './passkey-hardware-multisig-device';
import {
  AlertLine,
  CompareKeys,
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
  // An account holds at most five open requests: one a key did not sign yet is used again, until its lifetime is over.
  const challenge = useRef<WalletUltraDescriptorChallenge | undefined>(undefined);
  const [first, setFirst] = useState<WalletUltraDescriptorProof>();
  // The first proof as it stands now: its request can end while a second key is asked.
  const kept = useRef<WalletUltraDescriptorProof | undefined>(undefined);
  // The request ended while a key was asked for it or a first proof waited for the second one: both keys sign again.
  const [ended, setEnded] = useState(false);
  const signing = useRef(false);
  const stopWait = useRef<(() => void) | undefined>(undefined);
  const { busy, alert, run } = useMultisigRun(network, first && secondSignerText);
  // A fresh account view can end this proof too: the wallet is confirmed, or gone from the account.
  useViewDevice(device);
  useEffect(() => () => stopWait.current?.(), []);
  const holdsWalletKey = walletKey !== undefined && wallet.position(walletKey) >= 0;
  const withWallet = holdsWalletKey && first?.fingerprint !== walletKey.fingerprint;

  function keep(proof: WalletUltraDescriptorProof | undefined): void {
    kept.current = proof;
    setFirst(proof);
  }

  // The next key signs a new request, and is the first one again.
  function startOver(): void {
    stopWait.current?.();
    challenge.current = undefined;
    keep(undefined);
  }

  // Follows the lifetime wallet-api named for the request. One that is over on arrival says that the clock of this device
  // is ahead: then only wallet-api can tell.
  function follow({ expiresAt }: WalletUltraDescriptorChallenge): void {
    if (isOver(expiresAt)) return;
    stopWait.current = atEnd(expiresAt, () => {
      if (kept.current || signing.current) setEnded(true);
      startOver();
      // What the device still shows is of no use any more.
      if (signing.current) void device.close();
    });
  }

  async function bind(
    check: () => void,
    sign: (message: string) => Promise<WalletUltraDescriptorProof>,
  ): Promise<void> {
    if (!challenge.current) {
      const asked = await createWalletClient().ultraChallenge(session, wallet.descriptor);
      check();
      challenge.current = asked;
      follow(asked);
    }
    const request = challenge.current;
    signing.current = true;
    const proof = await sign(request.message).finally(() => (signing.current = false));
    check();
    // From here the answer of wallet-api says whether the request still counted.
    const { current: earlier } = kept;
    try {
      const id = await registerKeySet(session, wallet.descriptor, {
        challengeId: request.challengeId,
        proofs: earlier ? [earlier, proof] : [proof],
      });
      stopWait.current?.();
      onStored(id);
      check();
      onBound?.(id);
    } catch (error) {
      const code = errorCode(error);
      if (code === 'ProofInvalid') startOver();
      if (code !== 'SecondProofRequired') throw error;
      // Its request ended while wallet-api answered: this proof counts no longer.
      if (challenge.current !== request) throw coded('ProofInvalid');
      keep(proof);
      throw error;
    }
  }

  // Each action of the visitor takes the sentence of the ended request away.
  const start = (action: Parameters<typeof run>[0]) => {
    setEnded(false);
    return run(action);
  };

  const askWallet = () =>
    start((check) => bind(check, async (message) => signMultisigKeyProof(session.keys as KeyRing, wallet, message)));

  const askDevice = () =>
    start(async (check) => {
      // Connected first, by the click that asked for it: the browser opens its device window only then.
      await device.connect(network);
      check();
      const { fingerprint } = await device.member(wallet);
      if (fingerprint === kept.current?.fingerprint) {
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
      <AlertLine
        text={ended ? PASSKEY_ERROR_PROOF_INVALID : alert === PASSKEY_ERROR_SECOND_PROOF ? undefined : alert}
      />
      {unsupported === undefined && <CompareKeys />}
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
