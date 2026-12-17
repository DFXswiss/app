// The ticket the wallet's support chat shows, kept in the memory of the page only: no URL, history state or storage of
// the device holds it (CONTRIBUTING.md, "The device never stores wallet data"). A reload forgets it, and the chat then
// gives way to the list. It belongs to the wallet account it was chosen in; another account finds none.

interface ChosenTicket {
  account: string;
  uid: string;
  // Chosen right after the customer sent it: the chat says that the message arrived.
  sent: boolean;
}

let chosen: ChosenTicket | undefined;

export function chooseTicket(account: string, uid: string, sent = false): void {
  chosen = { account, uid, sent };
}

export function chosenTicket(account: string): { uid: string; sent: boolean } | undefined {
  return chosen?.account === account ? { uid: chosen.uid, sent: chosen.sent } : undefined;
}

// The chat showed the note of a sent message once; coming back to the ticket shows it no more.
export function ticketSeen(account: string): void {
  if (chosen?.account === account) chosen = { ...chosen, sent: false };
}

// For the tests: a page load starts without a chosen ticket.
export function forgetChosenTicket(): void {
  chosen = undefined;
}
