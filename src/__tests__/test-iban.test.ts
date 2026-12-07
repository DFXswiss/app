import { getTestIban, TEST_IBAN_GENERATOR } from '../../e2e/test-iban';

function inventedIban(account: string): string {
  const bban = `00000${account}`;
  const checksum = BigInt(98) - (BigInt(`${bban}121700`) % BigInt(97));
  return `CH${String(checksum).padStart(2, '0')}${bban}`;
}

describe('getTestIban', () => {
  const original = process.env.TEST_IBAN;

  afterEach(() => {
    if (original === undefined) delete process.env.TEST_IBAN;
    else process.env.TEST_IBAN = original;
  });

  it('returns a valid invented Swiss IBAN with spaces removed', () => {
    const iban = inventedIban('123456789012');
    process.env.TEST_IBAN = `${iban.slice(0, 4)} ${iban.slice(4, 9)} ${iban.slice(9)}`;
    expect(getTestIban()).toBe(iban);
  });

  it('accepts a known valid invented Swiss IBAN', () => {
    process.env.TEST_IBAN = 'CH8400000482913057716';
    expect(getTestIban()).toBe('CH8400000482913057716');
  });

  it.each([
    ['missing', undefined],
    ['wrong clearing', inventedIban('123456789012').replace('00000', '00001')],
    ['wrong checksum', `${inventedIban('123456789012').slice(0, 2)}00${inventedIban('123456789012').slice(4)}`],
    ['wrong shape', 'not-an-iban'],
  ])('rejects a %s value without echoing it', (_case, value) => {
    if (value === undefined) delete process.env.TEST_IBAN;
    else process.env.TEST_IBAN = value;

    expect(() => getTestIban()).toThrow(TEST_IBAN_GENERATOR);
    try {
      getTestIban();
    } catch (error) {
      if (value) expect(String(error)).not.toContain(value);
    }
  });
});
