import { refusalDetail, submitFailureCode } from '../components/home/wallet/passkey-submit';

describe('passkey submit failure', () => {
  it('reads the two documented submit codes and nothing else', () => {
    expect(submitFailureCode(Object.assign(new Error('x'), { code: 'submit-unknown' }))).toBe('submit-unknown');
    expect(submitFailureCode(Object.assign(new Error('x'), { code: 'submit-refused' }))).toBe('submit-refused');
    expect(submitFailureCode(Object.assign(new Error('x'), { code: 'txid-mismatch' }))).toBeUndefined();
    expect(submitFailureCode(new Error('Broadcast failed'))).toBeUndefined();
    expect(submitFailureCode({ code: 404 })).toBeUndefined();
    expect(submitFailureCode(null)).toBeUndefined();
    expect(submitFailureCode(undefined)).toBeUndefined();
    expect(submitFailureCode('submit-unknown')).toBeUndefined();
  });

  it("shows wallet-api's own answer of a refused submit when the cause carries one", () => {
    const refused = (cause: unknown) => Object.assign(new Error('wallet-api refused the transaction'), { cause });
    expect(refusalDetail(refused(new Error('PrepareExpired')))).toBe('PrepareExpired');
    expect(refusalDetail(refused(new Error('  ')))).toBeUndefined();
    expect(refusalDetail(refused('PrepareExpired'))).toBeUndefined();
    expect(refusalDetail(new Error('no cause'))).toBeUndefined();
    expect(refusalDetail(null)).toBeUndefined();
    expect(refusalDetail('refused')).toBeUndefined();
  });
});
