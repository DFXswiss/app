import {
  CreateSupportIssue,
  SupportIssue,
  SupportIssueReason,
  SupportIssueState,
  SupportIssueType,
  useSupportChat,
} from '@dfx.swiss/react';
import { toAttachment } from '../util/attachment-type';
import { toBase64 } from '../util/utils';

// The support logic the customer's support screens share: the support issue form and the chat of the app
// (support-issue.screen.tsx, chat.screen.tsx) and the passkey wallet's own support pages (src/components/wallet-support/).
// The SDK talks to the DFX API; this hook only prepares what it sends.

// The longest message the DFX API takes (POST support/issue and its messages).
export const SUPPORT_MESSAGE_MAX_LENGTH = 4000;

// The files the DFX API takes as an attachment, by their content (util/attachment-type.ts).
export const SUPPORT_FILE_ACCEPT = '.pdf, .jpeg, .jpg, .png';

// A ticket the support closed or cancelled; every other state is still open. A new message of the customer opens a
// closed ticket again (the DFX API).
export function isClosedTicket(state: SupportIssueState): boolean {
  return state === SupportIssueState.COMPLETED || state === SupportIssueState.CANCELED;
}

// The ticket the DFX API adds a new ticket's message to instead of creating one (POST support/issue): one of the same
// type and reason without a transaction, also a closed one. Undefined when it creates a new ticket.
export function ticketJoinedBy(
  tickets: SupportIssue[],
  type: SupportIssueType,
  reason: SupportIssueReason,
): SupportIssue | undefined {
  return tickets.find((ticket) => ticket.type === type && ticket.reason === reason && !ticket.transaction);
}

// Newest first, by the time each ticket was created.
export function newestTicketsFirst(tickets: SupportIssue[]): SupportIssue[] {
  return [...tickets].sort((a, b) => new Date(b.created).getTime() - new Date(a.created).getTime());
}

export interface Attachments {
  accepted: File[];
  // At least one file is no PDF, JPG or PNG by its content and was left out.
  refused: boolean;
}

// Keeps the files that are a PDF, JPG or PNG by their content, typed as what they are.
export async function supportAttachments(files: File[]): Promise<Attachments> {
  const checked = await Promise.all(files.map(toAttachment));
  const accepted = checked.filter((file): file is File => file !== undefined);
  return { accepted, refused: accepted.length < files.length };
}

export interface SupportTicket {
  // Creates the ticket (or adds to the one the DFX API joins) with its first message and the file, which goes as a
  // data URL with its name. Resolves with the uid of the ticket. Without `file` the request goes as it is, with a file
  // its caller read already (support-issue.screen.tsx reads it before its last check), and nothing is awaited before
  // the SDK's call.
  createTicket: (request: CreateSupportIssue, file?: File) => Promise<string>;
}

// Always the SDK's plain request (useSupportChat), never createSupportIssue of the chat context: that one adds the new
// message to whatever ticket the context still holds, also when the DFX API puts it into another ticket. The chat then
// loads the ticket by the uid this request answers.
// Accepted delay in the main app: when the DFX API adds the message to the very ticket the shared support context of
// /support already holds (support-issue.screen.tsx), the chat shows that ticket without the new message until the
// context's next sync (every 5 seconds while the chat is open). loadSupportIssue of the SDK returns early for the uid
// it holds, and the context offers no other way to load a ticket again or to take this request's answer, so the app
// cannot show the message at once without going back to createSupportIssue. What the SDK must offer: a forced reload
// of loadSupportIssue, or a create that takes the answer only into the ticket it names.
export function useSupportTicket(): SupportTicket {
  const { createIssue } = useSupportChat();

  async function createTicket(request: CreateSupportIssue, file?: File): Promise<string> {
    const withFile: CreateSupportIssue = file
      ? { ...request, file: await toBase64(file), fileName: file.name }
      : request;
    return (await createIssue(withFile)).uid;
  }

  return { createTicket };
}
