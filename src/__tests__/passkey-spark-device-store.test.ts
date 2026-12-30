import { readFileSync } from 'fs';
import { join } from 'path';

// CONTRIBUTING.md, "The device never stores wallet data": every place the passkey wallet keeps on the device is named in
// item 4 with its reason and its content. The Spark session of wallet-client.ts keeps the records of the Lightning
// payments started on this device (`sendRecords`, the package's `spark-send-records:<identity>` in the IndexedDB store
// `dfx-wallet`); this test pins that item 4 names that place with its reason, its content and its end, and that the
// texts of the wallet no longer say that the app keeps nothing about a payment.
const ROOT = join(__dirname, '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

function itemFour(): string {
  const contributing = read('CONTRIBUTING.md');
  const section = contributing.slice(contributing.indexOf('### The device never stores wallet data'));
  const start = section.indexOf('\n4. ');
  const end = section.indexOf('\n5. ', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return section.slice(start, end).replace(/\s+/g, ' ');
}

describe('the records of the Lightning payments on the device', () => {
  it('are kept by the Spark session of the wallet client', () => {
    expect(read('src/components/home/wallet/wallet-client.ts')).toMatch(/sendRecords: passwordDeviceStore\(\)/);
  });

  it('are named in item 4 with their place, content, reason and end', () => {
    const item = itemFour();
    expect(item).toContain('`sendRecords`');
    expect(item).toContain('`spark-send-records:<identity>`');
    expect(item).toContain('IndexedDB store `dfx-wallet`');
    for (const content of ['the scanned or typed text', 'the destination', 'the confirmed amount', 'the send id']) {
      expect(item).toContain(content);
    }
    expect(item).toMatch(/Required, because a payment that is taken up again/);
    for (const end of ['final, declined or refused', 'at the sign-out', '"Use another passkey"', '7 days']) {
      expect(item).toContain(end);
    }
  });

  it('are not denied by the texts of the wallet', () => {
    for (const path of [
      'src/components/home/wallet/passkey-spark-send.tsx',
      'src/components/home/wallet/passkey-spark-open.tsx',
      'docs/passkey-wallet.md',
      'scripts/handbook/metadata.json',
    ]) {
      const text = read(path).replace(/\s+/g, ' ');
      expect(text).not.toMatch(/nothing about a payment is kept in the browser/);
      expect(text).not.toMatch(/keeps nothing about a payment in the browser/);
      expect(text).not.toMatch(/Im Browser hält die App dazu nichts fest/);
      expect(text).not.toMatch(/im Browser hält die App dazu nichts fest/);
    }
  });
});
