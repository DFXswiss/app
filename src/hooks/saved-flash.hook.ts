import { useEffect, useRef, useState } from 'react';

// How long a setting that saves itself says "Saved".
const SAVED_MS = 2000;

/** Whether a setting says "Saved" now, and the call that makes it say so for two seconds. */
export function useSavedFlash(): [boolean, () => void] {
  const [visible, setVisible] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>();

  useEffect(() => () => clearTimeout(timeoutRef.current), []);

  function flash(): void {
    setVisible(true);
    clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => setVisible(false), SAVED_MS);
  }

  return [visible, flash];
}
