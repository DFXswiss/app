import { useRef } from 'react';
import { storageRemove } from '../util/safe-storage';

/**
 * The widget and the React library share localStorage with the host page and with every earlier widget on it. Their
 * session comes only from what the embedder configures for this mount, so the token, the active wallet and the stored
 * parameters an earlier mount (or an older version, which stored the host URL's redirect and type and an earlier
 * customer's prefill data) left there are removed. Only the app's own keys go: the host page's other storage,
 * sessionStorage included, is not the widget's to clear.
 */
export const WIDGET_SESSION_KEYS = ['dfx.authenticationToken', 'dfx.srv.activeWallet', 'dfx.srv.queryParams'];

export function clearWidgetSessionStorage(): void {
  WIDGET_SESSION_KEYS.forEach((key) => storageRemove('localStorage', key));
}

/**
 * Clears the stored widget session once per mount, during the first render, so it is gone before the SDK's provider
 * below reads the token. Attribute changes re-render the same mount and keep a session the customer started in it.
 */
export function useWidgetSessionReset(): void {
  const isCleared = useRef(false);
  if (!isCleared.current) {
    isCleared.current = true;
    clearWidgetSessionStorage();
  }
}
