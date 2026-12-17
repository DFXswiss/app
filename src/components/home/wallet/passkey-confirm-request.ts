// The open request of the payment confirmation of an e-mail account (wallet-api#176, packages#358, packages#356): the
// password gate of the wallet package asks for the wallet password through it, and the prompt of
// passkey-confirm-password.tsx answers it. One request at a time, in this tab's memory only; nothing of it is stored.

export const PASSKEY_CONFIRM_CANCELLED = 'The payment was not confirmed. Nothing was sent.';

/** The answer of the prompt: the password, and the e-mail address when it was asked for. */
export interface ConfirmationPassword {
  password: string;
  address?: string;
}

export interface ConfirmationRequest {
  id: number;
  // The failure of the previous try (a wrong password), shown on the prompt.
  error?: unknown;
  askAddress: boolean;
}

interface PendingRequest extends ConfirmationRequest {
  resolve: (answer: ConfirmationPassword) => void;
  reject: (error: unknown) => void;
}

let pending: PendingRequest | undefined;
let requests = 0;
const listeners = new Set<() => void>();

function publish(): void {
  listeners.forEach((listener) => listener());
}

/** Why the request ended without a password: the visitor cancelled it (`send-cancelled`, as the package names it). */
export function confirmationCancelled(): Error {
  return Object.assign(new Error(PASSKEY_CONFIRM_CANCELLED), { code: 'send-cancelled' });
}

/**
 * Asks the visitor for the wallet password of the open e-mail account (and the address with `askAddress`). A second
 * request while one is open replaces it, and the first one is cancelled.
 */
export function requestConfirmationPassword(
  options: { error?: unknown; askAddress?: boolean } = {},
): Promise<ConfirmationPassword> {
  pending?.reject(confirmationCancelled());
  return new Promise<ConfirmationPassword>((resolve, reject) => {
    requests += 1;
    pending = { id: requests, error: options.error, askAddress: options.askAddress === true, resolve, reject };
    publish();
  });
}

function settle(action: (request: PendingRequest) => void): void {
  const request = pending;
  if (!request) return;
  pending = undefined;
  publish();
  action(request);
}

/** Ends the open request with the visitor's answer. */
export function answerConfirmationPassword(answer: ConfirmationPassword): void {
  settle((request) => request.resolve(answer));
}

/** Ends the open request without a password: the gate fails and the payment is released. */
export function cancelConfirmationPassword(): void {
  settle((request) => request.reject(confirmationCancelled()));
}

export function subscribeConfirmationRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function currentConfirmationRequest(): ConfirmationRequest | undefined {
  return pending;
}

declare global {
  interface Window {
    __dfxHandbookConfirmationPassword?: typeof requestConfirmationPassword;
  }
}

/**
 * Outside production the request is also on `window`, beside the handbook's send callback
 * (`__dfxHandbookPasskeySend`, connect-passkey.tsx): the handbook and the mocked specs (e2e/passkey-email.spec.ts) let
 * that callback ask for the password through the real prompt, as the package's gate does, without a payment wallet-api
 * prepared. A production build never sets it.
 */
export function exposeConfirmationRequest(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  target: Window = window,
): void {
  if (nodeEnv === 'production') return;
  target.__dfxHandbookConfirmationPassword = requestConfirmationPassword;
}

exposeConfirmationRequest();
