import { useEffect, useRef, useState } from 'react';

// Copying in the passkey wallet: what every copy control says afterwards, visibly and to screen readers, the way the
// transaction page (passkey-tx-detail.tsx) and the desk (passkey-desk.tsx) already did. A refused or missing clipboard is
// said too, never silent (DFXswiss/app#2111).
export const COPY_FAILED = 'Clipboard is not available.';
export const TXID_COPIED = 'Transaction ID copied';
export const ADDRESS_COPIED = 'Address copied';
// As long as the desk's toast.
export const COPY_FEEDBACK_MS = 4000;

// Writes `text` to the clipboard. writeText is called at once, inside the tap that called this, which iOS Safari and an
// installed app need (user activation); true only when the browser confirmed the write.
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface CopyFeedback {
  // The text to show (an English key of the translation catalogs).
  text: string;
  ok: boolean;
}

// One copy feedback per screen: `copy(value, done)` writes the value and shows `done`, or COPY_FAILED, for
// COPY_FEEDBACK_MS. A second copy clears the line first, so a screen reader announces it again.
export function useCopyFeedback(): {
  feedback: CopyFeedback | undefined;
  copy: (value: string, done: string) => Promise<void>;
} {
  const [feedback, setFeedback] = useState<CopyFeedback>();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current !== undefined) clearTimeout(timer.current);
    };
  }, []);

  async function copy(value: string, done: string): Promise<void> {
    const written = writeClipboard(value);
    if (timer.current !== undefined) clearTimeout(timer.current);
    setFeedback(undefined);
    const ok = await written;
    if (!alive.current) return;
    setFeedback({ text: ok ? done : COPY_FAILED, ok });
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setFeedback(undefined);
    }, COPY_FEEDBACK_MS);
  }

  return { feedback, copy };
}
