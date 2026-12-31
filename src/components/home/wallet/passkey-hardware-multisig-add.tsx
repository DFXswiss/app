import { MultisigWallet } from '@dfx.swiss/wallet';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import type { PasskeyBitcoinNetwork } from './passkey-bitcoin';
import PasskeyHardwareMultisigProof from './passkey-hardware-multisig-proof';
import { PROOF_LATER } from './passkey-hardware-multisig-setup';
import type { OpenPasskey } from './passkey-session';
import { PasskeyRecipientCapture, type RecipientCaptureTexts } from './passkey-transfer';
import { createWalletClient } from './wallet-client';
import type { MultisigDeviceKey } from '../../../hardware/multisig-transport';
import { errorCode, type KeySet, multisigErrorText, originKey } from './passkey-hardware-multisig-api';
import { type MultisigDevice, useMultisigRun } from './passkey-hardware-multisig-device';
import {
  AlertLine,
  CHECK_WALLET_KEY,
  CopyText,
  HARDWARE_PRIMARY,
  HARDWARE_SECONDARY,
  HARDWARE_TEXT,
  KeyList,
  StepTitle,
  WALLET_KEY,
} from './passkey-hardware-multisig-parts';

export const WALLET_KEY_USE =
  'Use this key in another coordinator to build a wallet that this DFX Web Wallet can sign for.';
export const DESCRIPTOR_TEXTS: RecipientCaptureTexts = {
  hint: 'Point the camera at the QR code of the wallet descriptor',
  pasteInvalid: 'Nothing to paste',
  pasteInvalidHint: 'Copy the descriptor of the wallet first, or enter it by hand.',
  manualTitle: 'Enter descriptor',
  manualLabel: 'Descriptor of the wallet',
  cameraOffHint: 'Allow the camera to scan a QR code, or paste or enter the wallet instead.',
  cameraState: {
    insecure: 'QR scanning needs a secure connection (HTTPS). Paste or enter the wallet instead.',
    'no-camera': 'No camera was found. Paste or enter the wallet instead.',
    unavailable: 'QR scanning is not available in this browser.',
  },
};

interface MultisigAddProps {
  session: OpenPasskey;
  walletKey: MultisigDeviceKey | undefined;
  // The key sets this account has already.
  wallets: KeySet[];
  device: MultisigDevice;
  unsupported: string | undefined;
  onStored: () => void;
  onDone: (id: string | undefined) => void;
}

// Why a text is no wallet these pages take, or undefined for one they do; it is read on this device.
function refusal(value: string, network: PasskeyBitcoinNetwork): string | undefined {
  try {
    MultisigWallet.parse(value, network);
    return undefined;
  } catch (error) {
    return multisigErrorText(error, network);
  }
}

// An existing 2-of-3 wallet, by its descriptor. It is stored unbound first and then bound with the proof of one key; where
// another wallet account holds it, only the proof brings it here.
export default function PasskeyHardwareMultisigAdd({
  session,
  walletKey,
  wallets,
  device,
  unsupported,
  onStored,
  onDone,
}: MultisigAddProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const network = session.bitcoinNetwork;
  const { busy, alert, run } = useMultisigRun(network);
  const [wallet, setWallet] = useState<MultisigWallet>();
  const [proof, setProof] = useState(false);
  const stored = useRef<string | undefined>(undefined);
  // Another device of this account can confirm the wallet too: the newest answer then says so, and the wallet opens.
  const listed = wallets.find(({ descriptor }) => descriptor === wallet?.descriptor);
  const confirmed = proof && listed?.bound ? listed.id : undefined;
  useEffect(() => {
    if (confirmed !== undefined) onDone(confirmed);
  }, [confirmed]);

  const store = (added: MultisigWallet) =>
    run(async (check) => {
      if (listed?.bound) return onDone(listed.id);
      try {
        stored.current = (await createWalletClient().ultraRegister(session, added.descriptor)).id;
      } catch (error) {
        if (errorCode(error) !== 'DescriptorRegisteredElsewhere') throw error;
      }
      // The account holds it now, also when this view was left meanwhile.
      if (stored.current !== undefined) onStored();
      check();
      setProof(true);
    });

  if (!wallet) {
    return (
      <div data-testid="multisig-add">
        <StepTitle key="add">{t('Add an existing multisig wallet')}</StepTitle>
        <p className={`mb-4 mt-2 ${HARDWARE_TEXT}`}>
          {t('Paste, type or scan the descriptor of a 2-of-3 wallet. It holds public keys only.')}
        </p>
        <PasskeyRecipientCapture
          contained
          inline
          multiline
          texts={DESCRIPTOR_TEXTS}
          tileColumns={3}
          check={(value) => refusal(value, network)}
          onSelect={(value) => setWallet(MultisigWallet.parse(value, network))}
        />
        {walletKey && (
          <section aria-label={t(WALLET_KEY)} className="mt-6">
            <h3 className="text-base font-bold">{t(WALLET_KEY)}</h3>
            <p className={`mt-1 ${HARDWARE_TEXT}`}>{t(WALLET_KEY_USE)}</p>
            <CopyText value={originKey(walletKey)} copied="Key copied" />
            <p className={HARDWARE_TEXT}>{t(CHECK_WALLET_KEY, { path: walletKey.path })}</p>
          </section>
        )}
      </div>
    );
  }

  const name = t('Multisig wallet {{checksum}}', { checksum: wallet.checksum });
  if (!proof) {
    return (
      <div data-testid="multisig-add-keys">
        <StepTitle key="keys">{name}</StepTitle>
        <p className={`mt-2 ${HARDWARE_TEXT}`}>{t('Any two of these three keys send from this wallet.')}</p>
        <KeyList keys={wallet.keys} walletKey={walletKey} />
        <AlertLine text={alert} />
        <button type="button" className={`${HARDWARE_PRIMARY} mt-4`} disabled={busy} onClick={() => void store(wallet)}>
          {t(busy ? 'Saving the wallet…' : 'Add wallet')}
        </button>
        <button
          type="button"
          className={`${HARDWARE_SECONDARY} mt-3`}
          disabled={busy}
          onClick={() => setWallet(undefined)}
        >
          {t('Enter another descriptor')}
        </button>
      </div>
    );
  }

  return (
    <div data-testid="multisig-add-proof">
      <StepTitle key="proof">{name}</StepTitle>
      <PasskeyHardwareMultisigProof
        session={session}
        wallet={wallet}
        walletKey={walletKey}
        device={device}
        unsupported={unsupported}
        auto
        onStored={onStored}
        onBound={onDone}
      />
      <button type="button" className={`${HARDWARE_SECONDARY} mt-3`} onClick={() => onDone(stored.current)}>
        {t(PROOF_LATER)}
      </button>
    </div>
  );
}
