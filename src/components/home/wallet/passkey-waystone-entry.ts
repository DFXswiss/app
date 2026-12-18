import { useSyncExternalStore } from 'react';

// The way from the wallet's primary Receive and Send pages into Waystone (owner's order of 2026-12-18: Waystone must be
// found next to Bitcoin where a user receives and sends, not only further down the home page).
//
// The Waystone section of the home page (passkey-waystone.tsx) marks the session whose Waystone wallet it verified in
// the shared mode, with its address registered, and clears the mark when Waystone stops or is no longer offered. Only
// for the marked session do the Receive and Send pages offer Waystone next to Bitcoin; they open its sheet on the page
// itself. The mark is in the memory of this tab only, never stored, and holds no wallet data: a session token the tab
// already holds.

export type WaystoneSheet = 'receive' | 'send';

let readyToken: string | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The section verified Waystone for this session (shared mode, address registered), or nothing any more. */
export function setWaystoneReady(token: string | undefined): void {
  if (readyToken === token) return;
  readyToken = token;
  listeners.forEach((listener) => listener());
}

/** Whether the Receive and Send pages offer Waystone for this session. */
export function useWaystoneReady(token: string | undefined): boolean {
  return useSyncExternalStore(subscribe, () => token !== undefined && readyToken === token);
}
