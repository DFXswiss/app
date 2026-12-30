import {
  PASSKEY_ERROR_DEVICE_SIGNED,
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_KEY_ORIGIN,
  PASSKEY_ERROR_KEY_ORIGIN_TEST,
  PASSKEY_ERROR_MULTISIG_ONLY,
  PASSKEY_ERROR_NOT_IN_WALLET,
  PASSKEY_ERROR_WALLET_NOT_LOADED,
} from '../components/home/wallet/passkey-error-text';
import { DEVICE_KEYS, THREE_DEVICES, WALLET_KEY, WITH_WALLET, coded, listed } from '../test-utils/multisig';
import {
  multisigErrorText,
  namedReceive,
  originKey,
  readKeySet,
  SECOND_DECLINED,
  SECOND_FAILED,
  secondSignerText,
} from '../components/home/wallet/passkey-hardware-multisig-api';
import { DEVICE_ERROR_TEXT } from '../hardware/device-transport';

describe('what the own-key views share', () => {
  it('reads the descriptor of a key set on this device', () => {
    expect(readKeySet(THREE_DEVICES.descriptor, 'mainnet')?.keys).toEqual(THREE_DEVICES.keys);
    expect(readKeySet('wsh(multi(2,…))', 'mainnet')).toBeUndefined();
    // A wallet of another network is none of the open one.
    expect(readKeySet(THREE_DEVICES.descriptor, 'testnet4')).toBeUndefined();
  });

  it('names no receive address of wallet-api that this device does not derive itself', () => {
    const { address } = THREE_DEVICES.address(0, 0);
    expect(namedReceive(listed(THREE_DEVICES), 'mainnet')).toEqual({ address, index: 0 });
    const other = { address: WITH_WALLET.address(0, 0).address, index: 0 };
    expect(namedReceive(listed(THREE_DEVICES, { receive: other }), 'mainnet')).toEqual({
      line: PASSKEY_ERROR_WALLET_NOT_LOADED,
      scanning: false,
    });
  });

  it('writes a key with its origin as the descriptor does', () => {
    expect(originKey(DEVICE_KEYS[0])).toBe(`[${DEVICE_KEYS[0].fingerprint}/48h/0h/0h/2h]${DEVICE_KEYS[0].xpub}`);
    expect(THREE_DEVICES.descriptor).toContain(originKey(DEVICE_KEYS[0]));
    // KEY-3: the key of the open wallet for the public test vector of BIP-39; it never changes.
    expect(originKey(WALLET_KEY)).toBe(
      '[73c5da0a/48h/0h/0h/2h]xpub6DkFAXWQ2dHxq2vatrt9qyA3bXYU4ToWQwCHbf5XB2mSTexcHZCeKS1VZYcPoBd5X8yVcbXFHJR9R8UCVpt82VX1VhR28mCyxUFL4r6KFrf',
    );
  });

  it.each([
    ['a key without its origin', 'multisig-key-origin-missing', PASSKEY_ERROR_KEY_ORIGIN],
    ['a device that holds no key of the wallet', 'hardware-account-mismatch', PASSKEY_ERROR_NOT_IN_WALLET],
    ['a descriptor wallet-api refuses', 'DescriptorInvalid', PASSKEY_ERROR_MULTISIG_ONLY],
    ['a device that signed already', 'multisig-already-signed', PASSKEY_ERROR_DEVICE_SIGNED],
    ['a device that shows another address', 'hardware-address-mismatch', DEVICE_ERROR_TEXT.mismatch],
  ])('names %s', (_name, code, text) => {
    expect(multisigErrorText(coded(code), 'mainnet')).toBe(text);
  });

  it('has a sentence for an error without a code', () => {
    expect(multisigErrorText('aborted', 'mainnet')).toBe(PASSKEY_ERROR_FALLBACK);
  });

  it('shows the example of an origin with the coin type of the open network', () => {
    expect(multisigErrorText(coded('multisig-key-origin-missing'), 'mutinynet')).toBe(PASSKEY_ERROR_KEY_ORIGIN_TEST);
  });

  // The published simulator confirms every screen (docs/own-key-wallets.md, proof 6): the refusal is a stand-in here.
  it('never says that nothing was signed once the first key has signed', () => {
    const declined = coded('hardware-cancelled', { device: 'bitbox02' });
    expect(multisigErrorText(declined, 'mainnet')).toBe(DEVICE_ERROR_TEXT.declined);
    expect(secondSignerText(declined, 'mainnet')).toBe(SECOND_DECLINED);
    expect(secondSignerText(coded('hardware-invalid-message'), 'mainnet')).toBe(SECOND_FAILED);
    expect(secondSignerText(coded('invalid-signature'), 'mainnet')).not.toContain('Nothing was signed');
    expect(secondSignerText(coded('multisig-signer-unknown'), 'mainnet')).toBe(PASSKEY_ERROR_NOT_IN_WALLET);
  });
});
