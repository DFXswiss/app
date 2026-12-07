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

  it("names the reason of a refused submit by the text of wallet-api's code, never its raw message", () => {
    const refused = (cause: unknown) => Object.assign(new Error('wallet-api refused the transaction'), { cause });
    const coded = (code: string, statusCode: number) => Object.assign(new Error(code), { statusCode, code });
    expect(refusalDetail(refused(coded('PrepareExpired', 410)))).toBe(
      'This payment has expired. Nothing was sent. Please start it again.',
    );
    expect(refusalDetail(refused(coded('TransactionInvalid', 400)))).toBeUndefined();
    expect(refusalDetail(refused(new Error('PrepareExpired')))).toBeUndefined();
    expect(refusalDetail(refused(new Error('  ')))).toBeUndefined();
    expect(refusalDetail(refused('PrepareExpired'))).toBeUndefined();
    expect(refusalDetail(new Error('no cause'))).toBeUndefined();
    expect(refusalDetail(null)).toBeUndefined();
    expect(refusalDetail('refused')).toBeUndefined();
  });
});
