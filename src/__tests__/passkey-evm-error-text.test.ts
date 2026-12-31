import {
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

// A payment on an EVM network can end with any code of the two lists. None of their texts may send the user to Bitcoin.
const codes = [...new Set([...Object.keys(WALLET_API_ERROR_TEXTS), ...Object.keys(WALLET_PACKAGE_ERROR_TEXTS)])];
// The codes only a Bitcoin or a Lightning payment ends with.
const isOther = (code: string) => code === 'ParentReplaced' || /^spark/i.test(code);
it.each(codes.filter((code) => !isOther(code)))('the text of %s names neither bitcoin nor sats', (code) => {
  const { text } = evmErrorText(Object.assign(new Error(code), { code, statusCode: 400 }), assets);
  expect(text).not.toBe('');
  expect(text).not.toMatch(/bitcoin|\bBTC\b|\bsats?\b/i);
});
