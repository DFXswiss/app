import { useSyncExternalStore } from 'react';

// A phone or tablet: its main pointer is a finger. The user agent does not say so once the visitor asks for the
// desktop site, and the width of the page does not say so either.
const HANDHELD_MEDIA = '(pointer: coarse)';

function handheldMedia(): MediaQueryList | undefined {
  return typeof window.matchMedia === 'function' ? window.matchMedia(HANDHELD_MEDIA) : undefined;
}

function isHandheld(): boolean {
  return handheldMedia()?.matches ?? false;
}

function subscribeHandheld(onChange: () => void): () => void {
  const media = handheldMedia();
  // Safari before 14 has no addEventListener here: the page then keeps the answer of its last render
  media?.addEventListener?.('change', onChange);
  return () => media?.removeEventListener?.('change', onChange);
}

/** Whether the page runs on a phone or tablet, whose own screen the visitor cannot scan with it. */
export function useIsHandheld(): boolean {
  return useSyncExternalStore(subscribeHandheld, isHandheld);
}
