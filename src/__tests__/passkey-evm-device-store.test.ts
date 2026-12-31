import { readFileSync } from 'fs';
import { join } from 'path';
import { EVM_CANCELLED, EVM_CANCELLED_KEEP_MS, EVM_PAYMENTS } from '../components/home/wallet/passkey-evm-records';

// CONTRIBUTING.md, "The device never stores wallet data": item 4 names every place on the device with its content, its
// reason and its end. This test pins that it names the records of the payments on the EVM networks, and that no text of
// the wallet says that nothing of them is kept.
const ROOT = join(__dirname, '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8').replace(/\s+/g, ' ');

function entry(): string {
  const contributing = read('CONTRIBUTING.md');
  const start = contributing.indexOf('- The records of the payments on the EVM networks (`passkey-evm-records.ts`');
  const end = contributing.indexOf('- The display cache of the wallet offline (item 5).', start);
  expect(start).toBeGreaterThan(contributing.indexOf('### The device never stores wallet data'));
  expect(end).toBeGreaterThan(start);
  return contributing.slice(start, end);
}

describe('the records of the EVM payments on the device', () => {
  it('are named with their place, content, reason and end', () => {
    const text = entry();
    for (const part of ['IndexedDB store `dfx-wallet`', `\`${EVM_PAYMENTS}\``, `\`${EVM_CANCELLED}\``]) {
      expect(text).toContain(part);
    }
    expect(text).toContain('the signed transaction with its hash and its confirmation');
    expect(text).toMatch(/Required, because after a reload or in another tab/);
    expect(text).toMatch(/Required, because the device must not offer to speed up/);
    expect(text).toContain('An entry goes when its outcome is known, and at no other moment: not at the idle lock,');
    expect(text).toContain('at the sign-out, at "Use another passkey" or when the passkey is blocked');
    expect(text).toContain('`endEvmPayments`');
    expect(text).toContain(`An entry goes after ${EVM_CANCELLED_KEEP_MS / (24 * 60 * 60 * 1000)} days,`);
    expect(text).toContain('A session reads and removes only the entries of its own account.');
  });

  it('are not denied by the guide of the wallet', () => {
    const guide = read('docs/passkey-wallet.md');
    const section = guide.slice(guide.indexOf('### Auf Ethereum und den EVM-Netzen senden'));
    expect(section.slice(0, section.indexOf('### Prüfung vor der Signatur'))).not.toContain('nichts gespeichert');
  });
});
