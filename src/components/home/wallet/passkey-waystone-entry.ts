import { useSyncExternalStore } from 'react';

// The way from the wallet's primary Receive and Send pages into Waystone (owner's order of 2026-12-18: Waystone must be
// found next to Bitcoin where a user receives and sends, not only further down the home page).
//
// The Waystone section of the home page (passkey-waystone.tsx) marks the session whose Waystone wallet it verified in
// the shared mode, with its address registered. Only for that session do the Receive and Send pages offer Waystone next
// to Bitcoin; choosing it asks the section for its Receive or Send sheet and returns to the home page, where the section
// opens that sheet once it is ready again. Both are in the memory of this tab only, never stored, and hold no wallet
// data: a session token the tab already holds and the name of a sheet.

export type WaystoneSheet = 'receive' | 'send';

let readyToken: string | undefined;
let request: { token: string; sheet: WaystoneSheet } | undefined;
const listeners = new Set<() => void>();

function publish(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The section verified Waystone for this session (shared mode, address registered), or nothing any more. */
export function setWaystoneReady(token: string | undefined): void {
  if (readyToken === token) return;
  readyToken = token;
  if (request && request.token !== token) request = undefined;
  publish();
}

/** Whether the Receive and Send pages offer Waystone for this session. */
export function useWaystoneReady(token: string | undefined): boolean {
  return useSyncExternalStore(subscribe, () => token !== undefined && readyToken === token);
}

/** A page asks the section of this session to open a sheet. */
export function requestWaystoneSheet(token: string, sheet: WaystoneSheet): void {
  request = { token, sheet };
}

/** The sheet the section of this session is asked to open, taken once. */
export function takeWaystoneSheet(token: string): WaystoneSheet | undefined {
  if (request?.token !== token) return undefined;
  const { sheet } = request;
  request = undefined;
  return sheet;
}

/** Forgets both (tests, sign-out of the tab). */
export function resetWaystoneEntry(): void {
  readyToken = undefined;
  request = undefined;
  publish();
}
