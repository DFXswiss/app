// The id of an account (user data) as the API takes it in `support/<id>`: a positive safe integer. A
// route id that is missing or no such number (`/support/user/undefined`, `/compliance/user/abc`) must
// never reach the API, where `+id` would turn it into `support/NaN`.

export const INVALID_USER_DATA_ID = 'Invalid ID';

export function isUserDataId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

// The account id of a route parameter, or undefined when the text is not a positive integer in decimal digits.
export function parseUserDataId(value: string | undefined): number | undefined {
  if (value === undefined || !/^[1-9]\d*$/.test(value)) return undefined;
  const id = Number(value);
  return isUserDataId(id) ? id : undefined;
}

// The id itself, or an error before any request is built with it.
export function requireUserDataId(value: number): number {
  if (!isUserDataId(value)) throw new Error(INVALID_USER_DATA_ID);
  return value;
}
