import type { OpenDevice } from '../hardware/device-transport';
import {
  HARDWARE_SIGNER_MISSING,
  HardwareSignerMissing,
  accountKey,
  hardwareSigner,
  hardwareSignersAvailable,
  installHardwareSigners,
  type BitcoinPsbtSigner,
} from '../hardware/hardware-signer';

const device = { device: 'ledger', transport: 'webhid', ledger: {} } as unknown as OpenDevice;

describe('hardware signer adapter', () => {
  afterEach(() => installHardwareSigners(undefined));

  it('refuses every signer while the wallet package has not installed its signers', () => {
    expect(hardwareSignersAvailable()).toBe(false);
    expect(() => hardwareSigner(device, 'mainnet')).toThrow(HardwareSignerMissing);
    expect(() => hardwareSigner(device, 'mainnet')).toThrow(HARDWARE_SIGNER_MISSING);
    expect(new HardwareSignerMissing().name).toBe('HardwareSignerMissing');
  });

  it('hands the device and the network to the installed signers', () => {
    const signer = {} as BitcoinPsbtSigner;
    const factory = jest.fn(() => signer);
    installHardwareSigners(factory);

    expect(hardwareSignersAvailable()).toBe(true);
    expect(hardwareSigner(device, 'testnet')).toBe(signer);
    expect(factory).toHaveBeenCalledWith(device, 'testnet');
  });

  it('writes the account key with its origin for wallet-api', () => {
    expect(accountKey({ xpub: 'xpub6C', fingerprint: 'F23A9C01', path: "m/84'/0'/0'", scriptType: 'wpkh' })).toBe(
      '[f23a9c01/84h/0h/0h]xpub6C',
    );
  });
});
