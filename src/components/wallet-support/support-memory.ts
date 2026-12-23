// The ticket the wallet's support chat shows, kept in the memory of the page only: no URL, history state or storage of
// the device holds it (CONTRIBUTING.md, "The device never stores wallet data"). A reload forgets it, and the chat then
// gives way to the list. It belongs to the wallet account it was chosen in; another account finds none.

interface ChosenTicket {
  account: string;
  uid: string;
  // Chosen right after the customer sent it: the address the DFX API writes to when the support answers, which the
  // chat names in its note that the message arrived. The page that sent the ticket knows it (it read the account or
  // saved the address); the SDK's user context may hold no user (its own read keeps no error).
  sentTo?: string;
}

let chosen: ChosenTicket | undefined;

export function chooseTicket(account: string, uid: string, sentTo?: string): void {
  chosen = { account, uid, sentTo };
}

export function chosenTicket(account: string): { uid: string; sentTo?: string } | undefined {
  return chosen?.account === account ? { uid: chosen.uid, sentTo: chosen.sentTo } : undefined;
}

// The chat showed the note of a sent message once; coming back to the ticket shows it no more.
export function ticketSeen(account: string): void {
  if (chosen?.account === account) chosen = { ...chosen, sentTo: undefined };
}

// For the tests: a page load starts without a chosen ticket.
export function forgetChosenTicket(): void {
  chosen = undefined;
}

// The check after the merge mail ("I have confirmed"): the wallet signs in to DFX again, and that sign-in mounts the
// wallet's page afresh, so the page that started the check is gone when it answers. The check, with the address it is
// for, stays here (memory of the page only, like the chosen ticket) until the step of the merge mail of the same wallet
// account settles it, or a newer check replaces it. When the remounted page goes straight to the form (the account has
// an address now), the finished check stays behind unread: the e-mail steps do not show again for that account.
// Confirmed, the result names the address the DFX API answered for the account.
export type MailCheckResult = { mail: string } | 'unconfirmed' | 'failed';

interface MailCheck {
  account: string;
  mail: string;
  result: Promise<MailCheckResult>;
}

let mailCheck: MailCheck | undefined;

export function startMailCheck(account: string, mail: string, result: Promise<MailCheckResult>): void {
  mailCheck = { account, mail, result };
}

export function pendingMailCheck(account: string): { mail: string; result: Promise<MailCheckResult> } | undefined {
  return mailCheck?.account === account ? { mail: mailCheck.mail, result: mailCheck.result } : undefined;
}

// The result was shown (or the check is no longer wanted): a later visit starts with the address again.
export function endMailCheck(result?: Promise<MailCheckResult>): void {
  if (result === undefined || mailCheck?.result === result) mailCheck = undefined;
}
