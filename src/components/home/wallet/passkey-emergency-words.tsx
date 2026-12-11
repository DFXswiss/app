import { useEffect, useRef, useState } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { PASSKEY_PRF_UNSUPPORTED, passkeyDismissed, passkeyPrfUnsupported } from './passkey-host';
import { SECONDARY_BUTTON } from './passkey-login-frame';
import PasskeyWordsSheet from './passkey-words-sheet';
import { createWalletClient } from './wallet-client';

// M-03 part A: the recovery words are derived on this device from the passkey alone. This emergency way to them
// sits on the login screen and needs no wallet-api session, so it still works while wallet-api is unreachable.
// It is offered, never pushed: no step of the login waits for it (PO decision, no forced or nagging backup).

export const EMERGENCY_WORDS_LINK = 'Emergency: show recovery words';
export const EMERGENCY_SERVICE_DOWN =
  'The DFX service is not reachable right now. Your Bitcoin is safe. You can still show your words.';
export const EMERGENCY_ADDRESS_HEADING = 'First receive address';
export const EMERGENCY_ADDRESS_COMPARE =
  'Compare this address with the receive address of your wallet. If it is different, these words belong to another passkey.';
// The SDK checks the seed only against the cache entry of the passkey that was used (`seedChecked`); these texts
// say exactly that and nothing about other wallets of this device.
export const EMERGENCY_ADDRESS_CHECKED =
  'This passkey opened this wallet on this device before. This is its first receive address.';
export const EMERGENCY_DISMISSED = 'The passkey prompt was closed. No words were shown.';
export const EMERGENCY_SEED_MISMATCH =
  'This passkey no longer matches the wallet it opened on this device. No words were shown.';
export const EMERGENCY_FAILED = 'The words could not be shown. Please try again.';

// Every text this screen shows; a test keeps each one translated in German, French and Italian.
export const EMERGENCY_TEXTS = [
  EMERGENCY_WORDS_LINK,
  EMERGENCY_SERVICE_DOWN,
  EMERGENCY_ADDRESS_HEADING,
  EMERGENCY_ADDRESS_COMPARE,
  EMERGENCY_ADDRESS_CHECKED,
  EMERGENCY_DISMISSED,
  EMERGENCY_SEED_MISMATCH,
  EMERGENCY_FAILED,
];

// Answers that mean wallet-api (or the gateway in front of it) did not answer at all: no connection (status 0, as
// DfxHttpClient reports a failed fetch), a timeout, or a gateway that cannot reach the service. A refusal with a
// code (4xx) is an answer and stays with the login's own messages.
const UNREACHABLE_STATUS = new Set([0, 408, 502, 503, 504]);
// Where an SDK error may carry the error it wraps; bounded so a self-referencing error cannot loop.
const WRAPPED_ERROR_KEYS = ['cause', 'error'];
const MAX_WRAP_DEPTH = 3;

export function passkeyServiceUnreachable(error: unknown, depth = 0): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as Record<string, unknown>;
  if (typeof record.statusCode === 'number' && UNREACHABLE_STATUS.has(record.statusCode)) return true;
  if (depth >= MAX_WRAP_DEPTH) return false;
  return WRAPPED_ERROR_KEYS.some((key) => passkeyServiceUnreachable(record[key], depth + 1));
}

function exportNote(error: unknown): string {
  if (passkeyDismissed(error)) return EMERGENCY_DISMISSED;
  if (passkeyPrfUnsupported(error)) return PASSKEY_PRF_UNSUPPORTED;
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === 'seed-mismatch') return EMERGENCY_SEED_MISMATCH;
  return EMERGENCY_FAILED;
}

interface Revealed {
  words: string[];
  firstAddress: string;
  seedChecked: boolean;
}

export default function PasskeyEmergencyWords({ highlighted }: { highlighted: boolean }): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const [revealed, setRevealed] = useState<Revealed>();
  const link = useRef<HTMLButtonElement>(null);
  // Raised whenever the sheet closes, so an answer of an earlier export never fills a later sheet.
  const generation = useRef(0);

  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  function close(): void {
    generation.current += 1;
    setOpen(false);
    setBusy(false);
    setNote(undefined);
    setRevealed(undefined);
  }

  // Runs from the sheet's reveal button, inside its click: the passkey prompt needs that user activation.
  function reveal(): void {
    const current = ++generation.current;
    setBusy(true);
    setNote(undefined);
    createWalletClient()
      .exportRecovery()
      .then(
        (result) => {
          if (current === generation.current) setRevealed(result);
        },
        (caught: unknown) => {
          if (current === generation.current) setNote(exportNote(caught));
        },
      )
      .finally(() => {
        if (current === generation.current) setBusy(false);
      });
  }

  return (
    <div className="flex w-full flex-col items-center gap-2" data-testid="passkey-emergency-words">
      {highlighted ? (
        <p role="status" className="text-center text-dfxGray-800">
          {t(EMERGENCY_SERVICE_DOWN)}
        </p>
      ) : null}
      <button
        ref={link}
        type="button"
        className={
          highlighted
            ? SECONDARY_BUTTON
            : 'min-h-[44px] text-sm text-dfxGray-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2'
        }
        onClick={() => setOpen(true)}
      >
        {t(EMERGENCY_WORDS_LINK)}
      </button>
      {open ? (
        <PasskeyWordsSheet
          words={revealed?.words}
          afterWords={
            revealed ? (
              <div data-testid="passkey-emergency-address" className="mb-4 rounded-[16px] bg-dfxGray-300 p-4 text-sm">
                <b className="block font-semibold">{t(EMERGENCY_ADDRESS_HEADING)}</b>
                <code className="my-2 block break-all font-mono text-[15px]">{revealed.firstAddress}</code>
                <span className="block leading-5 text-dfxGray-800">
                  {t(revealed.seedChecked ? EMERGENCY_ADDRESS_CHECKED : EMERGENCY_ADDRESS_COMPARE)}
                </span>
              </div>
            ) : undefined
          }
          note={note}
          busy={busy}
          returnFocus={link.current}
          onReveal={reveal}
          onDone={close}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
