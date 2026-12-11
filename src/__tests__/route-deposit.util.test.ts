import { depositBlockchainsText, depositItems } from 'src/util/route-deposit.util';

const name = (blockchain: string): string => `chain:${blockchain}`;
const format = (address: string): string => `addr:${address}`;
const labels = { address: 'Deposit address', blockchains: 'Deposit blockchains' };

describe('depositBlockchainsText', () => {
  it('joins the names of the deposit blockchains', () => {
    expect(depositBlockchainsText({ address: '0xabc', blockchains: ['Ethereum', 'Base'] }, name)).toBe(
      'chain:Ethereum, chain:Base',
    );
  });

  it('is empty for a deposit without blockchains', () => {
    expect(depositBlockchainsText({ address: '0xabc', blockchains: [] }, name)).toBe('');
  });

  it('is empty for a route without a deposit', () => {
    expect(depositBlockchainsText(undefined, name)).toBe('');
  });
});

describe('depositItems', () => {
  it('lists the formatted deposit address and the deposit blockchains', () => {
    expect(depositItems({ address: '0xabc', blockchains: ['Ethereum'] }, labels, format, name)).toEqual([
      { label: 'Deposit address', text: 'addr:0xabc' },
      { label: 'Deposit blockchains', text: 'chain:Ethereum' },
    ]);
  });

  it('lists nothing for a route without a deposit', () => {
    expect(depositItems(undefined, labels, format, name)).toEqual([]);
  });
});
