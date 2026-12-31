import {
  PASSKEY_ERROR_NOT_SENT,
  passkeyErrorMessage,
  WALLET_API_ERROR_TEXTS,
  WALLET_PACKAGE_ERROR_TEXTS,
} from '../components/home/wallet/passkey-error-text';
import { evmAssets } from '../components/home/wallet/passkey-evm-assets';
import {
  EVM_ERROR_FALLBACK,
  EVM_ERROR_FEE_FUNDS,
  EVM_ERROR_FUNDS,
  EVM_ERROR_NOT_REGISTERED,
  EVM_ERROR_REPLACEMENT_NOT_SENT,
  EVM_ERROR_REPLACEMENT_TAKEN,
  EVM_ERROR_UNREACHABLE,
  EVM_ERROR_WRONG_NETWORK,
  evmErrorText,
} from '../components/home/wallet/passkey-evm-error-text';
import { REGISTRY } from '../__fixtures__/evm-wallet';

const assets = evmAssets(REGISTRY, ['Ethereum', 'Polygon']);
const refused = (refusal: unknown) => Object.assign(new Error('refused'), { code: 'evm-payment-refused', refusal });

it('says which coin does not cover the network fee, on which network, and how much is missing', () => {
  const refusal = { code: 'InsufficientFundsForFee', assetId: 'Polygon/POL', missing: '1250000000000000000' };
  expect(evmErrorText(refused(refusal), assets)).toEqual({
    text: EVM_ERROR_FEE_FUNDS,
    values: { network: 'Polygon PoS', coin: 'POL', missing: '1.25 POL' },
  });
});

it('says how much of the asset is missing', () => {
  const refusal = { code: 'InsufficientFunds', assetId: 'Ethereum/ZCHF', missing: '3000000000000000000' };
  expect(evmErrorText(refused(refusal), assets)).toEqual({
    text: EVM_ERROR_FUNDS,
    values: { network: 'Ethereum', coin: 'ZCHF', missing: '3 ZCHF' },
  });
});

it.each([
  ['an asset the registry does not list', { code: 'InsufficientFundsForFee', assetId: 'Base/ETH', missing: '1' }],
  ['no asset', { code: 'InsufficientFundsForFee', missing: '1' }],
  ['no amount', { code: 'InsufficientFundsForFee', assetId: 'Polygon/POL' }],
  ['an amount that is none', { code: 'InsufficientFundsForFee', assetId: 'Polygon/POL', missing: 'x' }],
])('keeps the general text of the code with %s', (_case, refusal) => {
  const error = refused(refusal);
  expect(evmErrorText(error, assets)).toEqual({ text: passkeyErrorMessage(error) });
  expect(evmErrorText(error, assets).text).not.toBe(EVM_ERROR_FALLBACK);
});

it('shows the common texts without bitcoin', () => {
  expect(evmErrorText(new Error('something'), assets).text).toBe(EVM_ERROR_FALLBACK);
  expect(evmErrorText(undefined, assets).text).toBe(EVM_ERROR_FALLBACK);
  expect(evmErrorText(null, assets).text).toBe(EVM_ERROR_FALLBACK);
  expect(evmErrorText({ code: 'NetworkMismatch', statusCode: 400 }, assets).text).not.toMatch(/bitcoin/i);
  expect(evmErrorText({ code: 'AddressNotRegistered', statusCode: 409 }, assets).text).toBe(EVM_ERROR_NOT_REGISTERED);
  for (const text of [EVM_ERROR_FALLBACK, EVM_ERROR_UNREACHABLE, EVM_ERROR_WRONG_NETWORK])
    expect(text).not.toMatch(/bitcoin/i);
});

// The payment a speed-up or a cancellation replaces is already on its way.
describe.each(['speedUp', 'cancel'] as const)('a refused %s', (kind) => {
  it.each([
    ['answered by wallet-api', { code: 'NonceTaken', statusCode: 409 }],
    ['inside the submit error of the package', { code: 'submit-refused', cause: { code: 'NonceTaken' } }],
  ])('says that the payment changed after NonceTaken, %s', (_case, error) => {
    expect(evmErrorText(error, assets, kind).text).toBe(EVM_ERROR_REPLACEMENT_TAKEN);
    expect(evmErrorText(error, assets).text).toBe(PASSKEY_ERROR_NOT_SENT);
  });

  it.each(['submit-refused', 'BroadcastRejected', 'PaymentNotSubmitted', 'PrepareExpired', 'WouldRevert'])(
    'does not ask to start the payment again after %s',
    (code) => {
      expect(evmErrorText({ code }, assets, kind).text).toBe(EVM_ERROR_REPLACEMENT_NOT_SENT);
      expect(evmErrorText({ code }, assets).text).toBe(passkeyErrorMessage({ code }));
    },
  );

  it('keeps every other text, also without a code', () => {
    expect(evmErrorText({ code: 'evm-fee-too-high' }, assets, kind)).toEqual(
      evmErrorText({ code: 'evm-fee-too-high' }, assets),
    );
    expect(evmErrorText(undefined, assets, kind).text).toBe(EVM_ERROR_FALLBACK);
  });

  it.each([...Object.keys(WALLET_API_ERROR_TEXTS), ...Object.keys(WALLET_PACKAGE_ERROR_TEXTS)])(
    'never asks to start the payment again after %s',
    (code) => {
      expect(evmErrorText({ code }, assets, kind).text).not.toMatch(/start it again/i);
    },
  );
});

// A payment on an EVM network can end with any code of the two lists. None of their texts may send the user to Bitcoin.
const codes = [...new Set([...Object.keys(WALLET_API_ERROR_TEXTS), ...Object.keys(WALLET_PACKAGE_ERROR_TEXTS)])];
// The codes only a Bitcoin or a Lightning payment ends with.
const isOther = (code: string) => code === 'ParentReplaced' || /^spark/i.test(code);
it.each(codes.filter((code) => !isOther(code)))('the text of %s names neither bitcoin nor sats', (code) => {
  const { text } = evmErrorText(Object.assign(new Error(code), { code, statusCode: 400 }), assets);
  expect(text).not.toBe('');
  expect(text).not.toMatch(/bitcoin|\bBTC\b|\bsats?\b/i);
});
