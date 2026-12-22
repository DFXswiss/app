import { TransactionError } from '@dfx.swiss/react';

/**
 * The stable codes the DFX API puts into the `code` field of a rejection the app acts on; the app branches on them,
 * not on messages.
 */
export enum ApiErrorCode {
  TRANSACTION_REQUEST_ALREADY_CONFIRMED = 'TRANSACTION_REQUEST_ALREADY_CONFIRMED',
  PAYMENT_LINK_NOT_ASSIGNED = 'PAYMENT_LINK_NOT_ASSIGNED',
}

/** The `code` of an API error or error body, or undefined when it carries none. */
export function getApiErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;

  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : undefined;
}

export function hasApiErrorCode(error: unknown, code: ApiErrorCode): boolean {
  return getApiErrorCode(error) === code;
}

/**
 * Maps API error messages to TransactionError enum values.
 *
 * @deprecated Reads the message text. Only the buy screens still call this, in the quote branch that also handles the
 * personal IBAN errors; it goes when they read the code the API sends with these rejections.
 */
export function getKycErrorFromMessage(message?: string): TransactionError | undefined {
  if (!message) return undefined;

  const errorMap: Record<string, TransactionError> = {
    EmailRequired: TransactionError.EMAIL_REQUIRED,
    RecommendationRequired: TransactionError.RECOMMENDATION_REQUIRED,
    'KYC required': TransactionError.KYC_REQUIRED,
    'Trading not allowed': TransactionError.TRADING_NOT_ALLOWED,
    KycDataRequired: TransactionError.KYC_DATA_REQUIRED,
    KycRequired: TransactionError.KYC_REQUIRED,
    KycRequiredInstant: TransactionError.KYC_REQUIRED_INSTANT,
    LimitExceeded: TransactionError.LIMIT_EXCEEDED,
    BankTransactionMissing: TransactionError.BANK_TRANSACTION_MISSING,
    BankTransactionOrVideoMissing: TransactionError.BANK_TRANSACTION_OR_VIDEO_MISSING,
    VideoIdentRequired: TransactionError.VIDEO_IDENT_REQUIRED,
    NationalityNotAllowed: TransactionError.NATIONALITY_NOT_ALLOWED,
    PaymentMethodNotAllowed: TransactionError.PAYMENT_METHOD_NOT_ALLOWED,
    // only sent while the API's switch kycTaxResidence is on; the app has no switch of its own for it
    TaxResidenceRequired: TransactionError.TAX_RESIDENCE_REQUIRED,
  };

  for (const [key, error] of Object.entries(errorMap)) {
    if (message.includes(key)) return error;
  }

  return undefined;
}
