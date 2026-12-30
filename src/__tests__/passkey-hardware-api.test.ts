import {
  HARDWARE_ACCOUNT_REFUSED,
  HARDWARE_ACCOUNT_REGISTERED,
  RECEIVE_ADDRESS_CAP,
  RECEIVE_SCANNING,
  RECEIVE_SYNC_ERROR,
  SEND_NOT_AVAILABLE,
  descriptorFingerprint,
  deviceAccountQuery,
  errorCode,
  hardwareReceive,
  registrationErrorText,
  sendsFromDevice,
  withdrawnSendText,
  type HardwareWalletEntry,
} from '../components/home/wallet/passkey-hardware-api';
import { PASSKEY_ERROR_WALLET_NOT_LOADED } from '../components/home/wallet/passkey-error-text';

// The account of the test vectors of BIP-84 (public test data, no funds) and its first receive addresses.
const XPUB =
  'xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V';
const DESCRIPTOR = `wpkh([73c5da0a/84h/0h/0h]${XPUB}/<0;1>/*)`;
const FIRST = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const SECOND = 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g';

function entry(patch: Partial<HardwareWalletEntry>): HardwareWalletEntry {
  return {
    id: 'w',
    kind: 'xpub',
    blockchains: ['Bitcoin'],
    watchOnly: true,
    spendableScriptTypes: [],
    syncState: 'synced',
    descriptor: null,
    addresses: [],
    ...patch,
  };
}

describe('hardware wallet calls of wallet-api', () => {
  it('asks wallet-api for the xpub wallets of the open blockchain as device accounts', () => {
    expect(deviceAccountQuery('Bitcoin')).toEqual({ kind: 'xpub', blockchain: 'Bitcoin' });
    expect(deviceAccountQuery('BitcoinTestnet4')).toEqual({ kind: 'xpub', blockchain: 'BitcoinTestnet4' });
  });

  it('shows wallet-api refusing an account key the wallet account holds already by its code', () => {
    expect(registrationErrorText({ statusCode: 409, code: 'DescriptorRegisteredInAccount' })).toBe(
      HARDWARE_ACCOUNT_REGISTERED,
    );
  });

  it.each([
    ['another refusal', { statusCode: 409, code: 'TooManyWallets' }],
    ['an error without a code', new Error('409')],
    ['no object', 'DescriptorRegisteredInAccount'],
    ['null', null],
  ])('shows the general text for %s', (_name, error) => {
    expect(registrationErrorText(error)).toBe(HARDWARE_ACCOUNT_REFUSED);
  });

  it('lets an account send that is confirmed and has coins the device can spend, and no other one', () => {
    expect(sendsFromDevice(entry({ device: { bound: true }, spendableScriptTypes: ['wpkh'] }))).toBe(true);
    expect(sendsFromDevice(undefined)).toBe(false);
  });

  const NOT_CONFIRMED = 'This wallet is not confirmed for this account. Confirm it with its key to send.';
  it.each<[string, Partial<HardwareWalletEntry>, string]>([
    ['bound without a script type', { device: { bound: true } }, SEND_NOT_AVAILABLE],
    ['not bound', { device: { bound: false }, spendableScriptTypes: ['wpkh'] }, NOT_CONFIRMED],
    ['no device account', { spendableScriptTypes: ['wpkh'] }, NOT_CONFIRMED],
  ])('says why an account does not send that is %s', (_name, patch, text) => {
    expect(sendsFromDevice(entry(patch))).toBe(false);
    expect(withdrawnSendText(entry(patch))).toBe(text);
  });

  it('reads the fingerprint of an account descriptor', () => {
    expect(descriptorFingerprint('wpkh([F23A9C01/84h/0h/0h]xpub/<0;1>/*)')).toBe('f23a9c01');
    expect(descriptorFingerprint('wpkh(xpub/<0;1>/*)')).toBeUndefined();
    expect(descriptorFingerprint(null)).toBeUndefined();
  });

  it('reads the code of a refusal, and none of anything else', () => {
    expect(errorCode({ code: 'WalletNotFound' })).toBe('WalletNotFound');
    for (const none of [{ code: 7 }, {}, null, undefined, 'WalletNotFound']) expect(errorCode(none)).toBeUndefined();
  });
});

// The wallet package runs for real here: the address on screen is the one this device derives from the registered key.
describe('the receive address of a wallet', () => {
  const address = (value: string, index: number, used: boolean) => ({
    blockchain: 'Bitcoin' as const,
    address: value,
    chain: 0,
    index,
    syncing: false,
    used,
  });

  it('is the one wallet-api names when this device derives the same', () => {
    const wallet = entry({
      descriptor: DESCRIPTOR,
      receive: { index: 1, address: SECOND },
      addresses: [address(FIRST, 0, true), address(SECOND, 1, false)],
    });
    expect(hardwareReceive(wallet, 'mainnet')).toEqual({ address: SECOND, index: 1, checkable: true });
  });

  it('is shown without a check on the device for an account no signer reaches', () => {
    const wallet = entry({
      descriptor: `wpkh([00000000/84h/0h/0h]${XPUB}/<0;1>/*)`,
      receive: { index: 0, address: FIRST },
      addresses: [address(FIRST, 0, false)],
    });
    expect(hardwareReceive(wallet, 'mainnet')).toEqual({ address: FIRST, index: 0, checkable: false });
  });

  it.each([
    ['another address than this device derives', { index: 1, address: FIRST }],
    ['an address the list names as used', { index: 0, address: FIRST }],
  ])('is not shown when wallet-api answers %s', (_name, receive) => {
    const wallet = entry({
      descriptor: DESCRIPTOR,
      receive,
      addresses: [address(FIRST, 0, true), address(SECOND, 1, false)],
    });
    expect(hardwareReceive(wallet, 'mainnet')).toEqual({ line: PASSKEY_ERROR_WALLET_NOT_LOADED, scanning: false });
  });

  it.each([
    ['scanning', RECEIVE_SCANNING, true],
    ['address-cap', RECEIVE_ADDRESS_CAP, false],
    ['sync-error', RECEIVE_SYNC_ERROR, false],
  ] as const)('says why there is none (%s)', (receiveMissing, line, scanning) => {
    const wallet = entry({ descriptor: DESCRIPTOR, receive: null, receiveMissing });
    expect(hardwareReceive(wallet, 'mainnet')).toEqual({ line, scanning });
  });

  // A wallet-api that does not name a receive address yet: the first one of the account, as before.
  it('is the first address of the account while wallet-api names none', () => {
    const change = { ...address('bc1qchange', 0, false), chain: 1 };
    expect(hardwareReceive(entry({ addresses: [change, address(FIRST, 0, false)] }), 'mainnet')).toEqual({
      address: FIRST,
      index: 0,
      checkable: true,
    });
    expect(hardwareReceive(entry({ addresses: [change] }), 'mainnet')).toEqual({
      line: RECEIVE_SCANNING,
      scanning: true,
    });
  });
});
