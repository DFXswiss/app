import { hasCapability, type WalletBuyCapability } from '../components/home/wallet-buy/wallet-buy-capabilities';

const NAMES: WalletBuyCapability[] = ['canRequestPersonalIban', 'screeningNoticeRequired'];

describe('hasCapability', () => {
  it.each(NAMES)('grants %s only for the value true', (name) => {
    expect(hasCapability({ capabilities: { [name]: true } }, name)).toBe(true);
    expect(hasCapability({ capabilities: { [name]: false } }, name)).toBe(false);
    expect(hasCapability({ capabilities: { [name]: 'true' } }, name)).toBe(false);
    expect(hasCapability({ capabilities: { [name]: 1 } }, name)).toBe(false);
  });

  it.each(NAMES)('refuses %s when the field, the capabilities or the user are missing or malformed', (name) => {
    // The other field alone grants nothing.
    const other = NAMES.find((item) => item !== name) as WalletBuyCapability;
    expect(hasCapability({ capabilities: { [other]: true } }, name)).toBe(false);
    expect(hasCapability({ capabilities: {} }, name)).toBe(false);
    expect(hasCapability({}, name)).toBe(false);
    expect(hasCapability({ capabilities: null }, name)).toBe(false);
    expect(hasCapability({ capabilities: 'yes' }, name)).toBe(false);
    expect(hasCapability(undefined, name)).toBe(false);
    expect(hasCapability(null, name)).toBe(false);
    expect(hasCapability('user', name)).toBe(false);
  });
});
