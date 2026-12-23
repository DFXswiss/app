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
 * The codes PUT /v1/buy/paymentInfos sends with a trade or KYC rejection, each equal to its message, and the
 * TransactionError the buy screens show for it. Built on first use, so a module that only imports this file never
 * reads TransactionError while it loads.
 */
let buyQuoteErrorCodes: ReadonlyMap<string, TransactionError> | undefined;

function getBuyQuoteErrorCodes(): ReadonlyMap<string, TransactionError> {
  buyQuoteErrorCodes ??= new Map([
    ['EmailRequired', TransactionError.EMAIL_REQUIRED],
    ['RecommendationRequired', TransactionError.RECOMMENDATION_REQUIRED],
    ['KycRequired', TransactionError.KYC_REQUIRED],
    ['PaymentMethodNotAllowed', TransactionError.PAYMENT_METHOD_NOT_ALLOWED],
  ]);
  return buyQuoteErrorCodes;
}

/** The TransactionError of a buy quote rejection's `code`, or undefined when it carries none of these codes. */
export function getBuyQuoteErrorFromCode(error: unknown): TransactionError | undefined {
  const code = getApiErrorCode(error);
  return code === undefined ? undefined : getBuyQuoteErrorCodes().get(code);
}
