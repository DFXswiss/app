import { useEffect, useRef, useState } from 'react';

// Copying in the passkey wallet: what every copy control says afterwards, visibly and to screen readers, the way the
// transaction page (passkey-tx-detail.tsx) and the desk (passkey-desk.tsx) already did. A refused or missing clipboard is
// said too, never silent (DFXswiss/app#2111).
export const COPY_FAILED = 'Clipboard is not available.';
export const TXID_COPIED = 'Transaction ID copied';
export const ADDRESS_COPIED = 'Address copied';
export const PAYMENT_REQUEST_COPIED = 'Payment request copied';
// The label of a copy tile whose copy the clipboard refused (Receive, which has no room for a line under its tiles).
export const COPY_REFUSED_TILE = 'Not copied';
// As long as the desk's toast.
export const COPY_FEEDBACK_MS = 4000;

// The copy of a browser without the asynchronous clipboard, or one that refused it: a selected text field and the copy
// command, as the sign-in's Copy link always did. False when the browser does not copy.
function copyBySelection(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.top = '0';
  field.style.left = '-9999px';
  document.body.appendChild(field);
  try {
    field.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

// Writes `text` to the clipboard and answers whether it is there. writeText is called at once, inside the tap that
// called this, which iOS Safari and an installed app need (user activation); without it, or when the browser refused it,
// the copy by selection is tried. False only when both failed. `isCurrent` (optional) says whether this copy is still
// the latest one: a refusal that comes after a newer copy tries no copy by selection, which would put the older value
// back on the clipboard over the newer one; that copy then answers false.
export async function writeClipboard(text: string, isCurrent?: () => boolean): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return copyBySelection(text);
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (isCurrent && !isCurrent()) return false;
    return copyBySelection(text);
  }
}

export interface CopyFeedback {
  // The text to show (an English key of the translation catalogs).
  text: string;
  ok: boolean;
}

// One copy feedback per screen: `copy(value, done)` writes the value and shows `done`, or COPY_FAILED, for
// COPY_FEEDBACK_MS. A second copy clears the line first, so a screen reader announces it again; only the latest copy
// shows its result and owns the timer. `reset` drops the feedback and any copy still running, for a screen whose
// copied value changed (another receive address), so the line never names a value that is not on the clipboard.
export function useCopyFeedback(): {
  feedback: CopyFeedback | undefined;
  copy: (value: string, done: string) => Promise<void>;
  reset: () => void;
} {
  const [feedback, setFeedback] = useState<CopyFeedback>();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(0);
  const alive = useRef(true);

  function stopTimer(): void {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
  }

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopTimer();
    };
  }, []);

  async function copy(value: string, done: string): Promise<void> {
    const own = ++latest.current;
    // Written at once, inside the tap; only the latest copy of a screen that is still there may fall back to the copy
    // by selection, so a late refusal never puts an older value back over a newer one.
    const written = writeClipboard(value, () => alive.current && own === latest.current);
    stopTimer();
    setFeedback(undefined);
    const ok = await written;
    if (!alive.current || own !== latest.current) return;
    setFeedback({ text: ok ? done : COPY_FAILED, ok });
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setFeedback(undefined);
    }, COPY_FEEDBACK_MS);
  }

  function reset(): void {
    latest.current += 1;
    stopTimer();
    setFeedback(undefined);
  }

  return { feedback, copy, reset };
}
