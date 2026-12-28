import { createContext, useContext, useLayoutEffect, useRef } from 'react';

// The Back of the page header while the Lightning view of the send page shows (passkey-transfer.tsx). The view takes it
// over, so that leaving a payment it holds open (the confirm step) ends that payment before the camera opens again;
// without a view that took it over, the header goes back to the camera as before.
export type LightningBackRegistry = (back: (() => void) | undefined) => void;

export const LightningBackContext = createContext<LightningBackRegistry | undefined>(undefined);

// Hands `back` to the header of the send page while the calling view is mounted; always the newest `back`.
export function useLightningBack(back: () => void): void {
  const register = useContext(LightningBackContext);
  const latest = useRef(back);
  latest.current = back;
  useLayoutEffect(() => {
    if (!register) return undefined;
    register(() => latest.current());
    return () => register(undefined);
  }, [register]);
}
