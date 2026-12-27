import type { Page } from '@playwright/test';

/**
 * What the browser keeps of the passkey wallet, read through the page the way the app reads it (the IndexedDB store
 * `dfx-wallet` and the reload marker in localStorage; src/components/home/wallet/passkey-reload.ts). This fixture only
 * reads. The app alone writes and removes these entries, except that PW-OF-011 in `passkey-offline-kept.spec.ts`
 * removes `ownTitle` from each merged row of the display copy.
 *
 * - the reload entry (switch `walletReload`): the entry with a session `token`;
 * - the display copy of the offline view (switch `walletOfflineView`): the entry with `syncedAt` and `accountId`;
 * - the reload marker `dfx.wallet.reload.v1`: the end of the kept session, which a sign-out or lock removes.
 */

export const RELOAD_MARKER = 'dfx.wallet.reload.v1';

type Kept = 'entry' | 'display';

/** The kept value of `kind` with its keys and its text, or undefined when the browser keeps none. */
async function kept(page: Page, kind: Kept): Promise<{ keys: string[]; text: string } | undefined> {
  return page.evaluate(
    (wanted) =>
      new Promise<{ keys: string[]; text: string } | undefined>((resolve, reject) => {
        const open = indexedDB.open('dfx-wallet');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const names = Array.from(db.objectStoreNames);
          if (names.length === 0) return resolve(undefined);
          const transaction = db.transaction(names, 'readonly');
          const values: Record<string, unknown>[] = [];
          let pending = names.length;
          for (const name of names) {
            const all = transaction.objectStore(name).getAll();
            all.onerror = () => reject(all.error);
            all.onsuccess = () => {
              for (const row of all.result as unknown[]) {
                const value = ((row as { value?: unknown })?.value ?? row) as Record<string, unknown> | undefined;
                if (value && typeof value === 'object') values.push(value);
              }
              pending -= 1;
              if (pending > 0) return;
              const found = values.find((value) =>
                wanted === 'entry'
                  ? typeof value.token === 'string'
                  : typeof value.syncedAt === 'number' && typeof value.accountId === 'string',
              );
              resolve(
                found && {
                  keys: Object.keys(found).sort(),
                  text: JSON.stringify(found, (_key, item) =>
                    ArrayBuffer.isView(item) || item instanceof ArrayBuffer
                      ? Array.from(new Uint8Array(item as ArrayBuffer))
                      : item,
                  ),
                },
              );
            };
          }
        };
      }),
    kind,
  );
}

/** The reload entry the browser keeps for the open wallet. */
export function keptReloadEntry(page: Page): Promise<{ keys: string[]; text: string } | undefined> {
  return kept(page, 'entry');
}

/** The display copy of the offline view the browser keeps beside the reload entry. */
export function keptDisplayCopy(page: Page): Promise<{ keys: string[]; text: string } | undefined> {
  return kept(page, 'display');
}

/** The reload marker in localStorage, or null. */
export function reloadMarker(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), RELOAD_MARKER);
}
