// A contact chosen for a payment: only its name and the one address, in the memory of the page and only until the send
// page is left. Never in a URL, the browser history or a store. The desk mounts anew with each page, so it is no state
// of a component. It belongs to the session that chose it and ends with it (setOpenPasskey in passkey-session.ts). The
// file imports nothing, so the session store can use it.
export interface ChosenContact {
  name: string;
  address: string;
}

let chosen: { token: string; contact: ChosenContact } | undefined;

export function chooseContact(token: string, contact: ChosenContact): void {
  chosen = { token, contact };
}

export function chosenContact(token: string | undefined): ChosenContact | undefined {
  return chosen !== undefined && chosen.token === token ? chosen.contact : undefined;
}

export function forgetChosenContact(): void {
  chosen = undefined;
}
