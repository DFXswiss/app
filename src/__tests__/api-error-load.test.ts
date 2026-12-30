// A suite that mocks '@dfx.swiss/react' without TransactionError and imports a module that imports api-error.ts
// (payment-link.context.tsx, for example) must load: api-error.ts reads TransactionError only when it maps a code.
jest.mock('@dfx.swiss/react', () => ({}));

import { ApiErrorCode, getApiErrorCode, hasApiErrorCode } from '../util/api-error';

describe('api-error without TransactionError', () => {
  it('loads and reads codes under a mock of @dfx.swiss/react without TransactionError', () => {
    expect(getApiErrorCode({ code: 'PAYMENT_LINK_NOT_ASSIGNED' })).toBe('PAYMENT_LINK_NOT_ASSIGNED');
    expect(hasApiErrorCode({ code: 'PAYMENT_LINK_NOT_ASSIGNED' }, ApiErrorCode.PAYMENT_LINK_NOT_ASSIGNED)).toBe(true);
  });
});
