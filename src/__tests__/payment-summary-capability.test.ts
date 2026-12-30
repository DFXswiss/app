import { canViewPaymentSummary } from 'src/util/payment-summary-capability.util';

describe('canViewPaymentSummary', () => {
  it('grants the statistics only when the company sign-in names them as true', () => {
    expect(canViewPaymentSummary({ accessToken: 't', capabilities: { canViewPaymentSummary: true } })).toBe(true);
  });

  it.each<[string, object | undefined]>([
    ['off', { accessToken: 't', capabilities: { canViewPaymentSummary: false } }],
    ['an API without the feature', { accessToken: 't' }],
    ['capabilities without the field', { accessToken: 't', capabilities: {} }],
    ['null capabilities', { accessToken: 't', capabilities: null }],
    ['capabilities that are no object', { accessToken: 't', capabilities: 'all' }],
    ['a value that is no boolean', { accessToken: 't', capabilities: { canViewPaymentSummary: 'true' } }],
    ['no answer', undefined],
  ])('reads %s as not available', (_label: string, answer: object | undefined) => {
    expect(canViewPaymentSummary(answer)).toBe(false);
  });
});
