// Stored in a screen's error state in place of the raw API message when a quote request is
// rejected with 401: a retry would resend the rejected request, so the customer signs in again.
export const SESSION_EXPIRED_ERROR = 'quote-request-error/session-expired';
