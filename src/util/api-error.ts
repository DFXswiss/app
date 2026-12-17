import { TransactionError } from '@dfx.swiss/react';

/**
 * The stable codes the DFX API puts into the `code` field of a rejection; the app branches on them, not on messages.
 * KYC and trade rejections keep their TransactionError value as code (see getKycErrorFromApiError).
 */
export enum ApiErrorCode {
  IDENT_DATA_INCOMPLETE = 'IDENT_DATA_INCOMPLETE',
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

/** The KYC or trade rejection an API error stands for, read from its code; undefined for every other error. */
export function getKycErrorFromApiError(error: unknown): TransactionError | undefined {
  const code = getApiErrorCode(error);
  if (!code) return undefined;

  // The KYC and trade rejections the API answers as an HTTP error instead of a quote with an error field; their code
  // is the TransactionError value.
  const kycErrors: TransactionError[] = [
    TransactionError.EMAIL_REQUIRED,
    TransactionError.RECOMMENDATION_REQUIRED,
    TransactionError.KYC_REQUIRED,
    TransactionError.TRADING_NOT_ALLOWED,
    TransactionError.KYC_DATA_REQUIRED,
    TransactionError.KYC_REQUIRED_INSTANT,
    TransactionError.LIMIT_EXCEEDED,
    TransactionError.BANK_TRANSACTION_MISSING,
    TransactionError.BANK_TRANSACTION_OR_VIDEO_MISSING,
    TransactionError.VIDEO_IDENT_REQUIRED,
    TransactionError.NATIONALITY_NOT_ALLOWED,
    TransactionError.PAYMENT_METHOD_NOT_ALLOWED,
  ];

  return kycErrors.find((kycError) => kycError === code);
}

/**
 * Maps API error messages to TransactionError enum values.
 *
 * @deprecated Reads the message text. Use getKycErrorFromApiError, which reads the code. Only the buy screens still
 * call this, in the quote branch that also handles the personal IBAN errors; it goes when they move to the code.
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
  };

  for (const [key, error] of Object.entries(errorMap)) {
    if (message.includes(key)) return error;
  }

  return undefined;
}
