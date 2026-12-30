/**
 * The BitBox02 parts of the harness without a stack, a browser or a simulator: the relay (fixtures/bitbox02-relay.ts)
 * against a local TCP server in the place of a simulator, the reader of its screens (fixtures/bitbox02-screens.ts,
 * fixtures/bitbox02-simulators.ts) and the account of the cases (fixtures/bitbox02-multisig.ts). That the relay carries a
 * real firmware is proven by the cases with the simulators only.
 */
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';
import { expect, test } from '@playwright/test';
import { ethers } from 'ethers';
import { mnemonicFingerprint, regtestAccountTpub, testnetPublicKey, withDescriptorChecksum } from './fixtures/bip84';
import {
  inOrder,
  messageSigner,
  multisigDescriptor,
  multisigScriptConfig,
  publicKeyBelow,
  strangerKey,
  type AccountKey,
} from './fixtures/bitbox02-multisig';
import { successorBundle } from './fixtures/bitbox02-page';
import { BitBox02Relay, REPORT_BYTES, type PageSocket, type SimulatorAddress } from './fixtures/bitbox02-relay';
import { readScreens } from './fixtures/bitbox02-screens';
import { Display, PUBLISHED_TEST_MNEMONIC, simulator } from './fixtures/bitbox02-simulators';

const report = (fill: number) => Buffer.alloc(REPORT_BYTES, fill);
const PLUGGED = '{"type":"plugged","plugged":true}';
const UNPLUGGED = '{"type":"plugged","plugged":false}';
const OPENED = '{"type":"opened"}';
const REFUSED = '{"type":"refused"}';

/** The page's end of the socket: what the relay sent, and the messages the page sends. */
class FakePage implements PageSocket {
  readonly got: (string | Buffer)[] = [];
  private message: (message: string | Buffer) => void = () => undefined;
  private closed: () => void = () => undefined;

  send(message: string | Buffer): void {
    this.got.push(typeof message === 'string' ? message : Buffer.from(message));
  }
  onMessage(handler: (message: string | Buffer) => void): void {
    this.message = handler;
  }
  onClose(handler: () => void): void {
    this.closed = handler;
  }
  say(message: string | Buffer): void {
    this.message(message);
  }
  leave(): void {
    this.closed();
  }
  open(): void {
    this.say('{"type":"open"}');
  }
}

/** A TCP server in the place of a simulator: the bytes it received, and its current connection. */
async function startDevice(): Promise<{
  address: SimulatorAddress;
  received: () => Buffer;
  connections: net.Socket[];
  stop: () => Promise<void>;
}> {
  let bytes = Buffer.alloc(0);
  const connections: net.Socket[] = [];
  const server = net.createServer((socket) => {
    connections.push(socket);
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      bytes = Buffer.concat([bytes, chunk]);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    address: { host: '127.0.0.1', port: (server.address() as net.AddressInfo).port },
    received: () => bytes,
    connections,
    stop: () =>
      new Promise((resolve) => {
        for (const socket of connections) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

test.describe('The relay of the BitBox02 simulators', () => {
  let device: Awaited<ReturnType<typeof startDevice>>;
  let relay: BitBox02Relay;
  let page: FakePage;

  test.beforeEach(async () => {
    device = await startDevice();
    relay = new BitBox02Relay();
    page = new FakePage();
    relay.serve(page);
  });
  test.afterEach(async () => {
    relay.unplug();
    await device.stop();
  });

  async function open(): Promise<void> {
    relay.plugIn(device.address);
    page.open();
    await expect.poll(() => page.got.at(-1)).toBe(OPENED);
  }

  test('passes whole reports in both directions', async () => {
    expect(relay.connected).toBe(false);
    await open();
    expect(relay.connected).toBe(true);
    expect(page.got).toEqual([UNPLUGGED, PLUGGED, OPENED]);
    page.say(report(1));
    await expect.poll(() => device.received().length).toBe(REPORT_BYTES);
    expect(device.received()).toEqual(report(1));
    expect(relay.passed).toBe(1);
    // Two reports in pieces that do not end at a report's end.
    const answer = Buffer.concat([report(2), report(3)]);
    device.connections[0].write(answer.subarray(0, 100));
    await expect.poll(() => page.got.length).toBe(4);
    device.connections[0].write(answer.subarray(100));
    await expect.poll(() => page.got.length).toBe(5);
    expect(page.got.slice(3)).toEqual([report(2), report(3)]);
  });

  test('refuses to open without a device, a device that is open, and one that does not answer', async () => {
    page.open();
    expect(page.got).toEqual([UNPLUGGED, REFUSED]);
    await open();
    const other = new FakePage();
    relay.serve(other);
    other.open();
    expect(other.got).toEqual([PLUGGED, REFUSED]);
    // Closing or reporting without having opened changes nothing for the page that has.
    other.say('{"type":"close"}');
    other.say(report(9));
    page.say(report(1));
    await expect.poll(() => device.received().length).toBe(REPORT_BYTES);
    expect(device.received()).toEqual(report(1));

    const address = device.address;
    await device.stop();
    await expect.poll(() => page.got.at(-1)).toBe(UNPLUGGED);
    relay.plugIn(address);
    page.open();
    await expect.poll(() => page.got.at(-1)).toBe(REFUSED);
  });

  test('holds reports until they are released, in their order', async () => {
    await open();
    relay.hold();
    const held = relay.requestHeld();
    page.say(report(1));
    page.say(report(2));
    await held;
    await relay.requestHeld();
    expect(relay.passed).toBe(0);
    relay.release();
    await expect.poll(() => device.received().length).toBe(2 * REPORT_BYTES);
    expect(device.received()).toEqual(Buffer.concat([report(1), report(2)]));
    page.say(report(3));
    await expect.poll(() => device.received().length).toBe(3 * REPORT_BYTES);
  });

  for (const [how, end] of [
    ['unplugged', () => relay.unplug()],
    ['closed by the page', () => page.say('{"type":"close"}')],
    ['left by the page', () => page.leave()],
  ] as const) {
    test(`a held request never reaches a device that is ${how}, and the device opens again`, async () => {
      await open();
      relay.hold();
      page.say(report(1));
      await relay.requestHeld();
      end();
      expect(relay.connected).toBe(false);
      relay.release();
      const next = new FakePage();
      relay.serve(next);
      relay.plugIn(device.address);
      next.open();
      await expect.poll(() => next.got.at(-1)).toBe(OPENED);
      next.say(report(2));
      await expect.poll(() => device.received().length).toBe(REPORT_BYTES);
      expect(device.received()).toEqual(report(2));
    });
  }

  test('the end of its page ends the connection, so the next page gets the device', async () => {
    await open();
    await expect.poll(() => device.connections.length).toBe(1);
    const messages = page.got.length;
    relay.close();
    await expect.poll(() => device.connections[0].closed).toBe(true);
    // The page is gone, so nothing is sent to it.
    expect(page.got.length).toBe(messages);
    const next = new BitBox02Relay();
    page = new FakePage();
    next.serve(page);
    next.plugIn(device.address);
    page.open();
    await expect.poll(() => page.got.at(-1)).toBe(OPENED);
    next.close();
  });

  test('holds from the request after the ones that may pass, and records the opcode of every request', async () => {
    // The first report of a request has the highest bit of its command set; the opcode follows the two length bytes.
    const request = (opcode: number) => {
      const first = report(0);
      first[4] = 0xc1;
      first[7] = opcode;
      return first;
    };
    await open();
    relay.hold(1);
    page.say(request(0));
    page.say(report(5));
    await expect.poll(() => device.received().length).toBe(2 * REPORT_BYTES);
    page.say(request(1));
    page.say(report(6));
    await relay.requestHeld();
    expect(relay.passed).toBe(2);
    expect(relay.opcodes).toEqual([0, 1]);
    relay.release();
    page.say(request(3));
    await expect.poll(() => device.received().length).toBe(5 * REPORT_BYTES);
    expect(device.received()).toEqual(Buffer.concat([request(0), report(5), request(1), report(6), request(3)]));
    expect(relay.opcodes).toEqual([0, 1, 3]);
  });

  test('a report of another size is an error', async () => {
    await open();
    expect(() => page.say(Buffer.alloc(63))).toThrow('a report of 63 bytes, not 64');
  });
});

test("the page of the harness gets the maker's successor library in one file", async () => {
  const bundle = await successorBundle();
  expect(bundle).toMatch(/export \{[^}]*\bbitbox02ConnectWebHID\b[^}]*\bensureError\b/);
  // Nothing is left for the browser to resolve.
  expect(bundle).not.toMatch(/^\s*(import\b[^(]|export\b.*\bfrom\b)/m);
  expect(successorBundle()).toBe(successorBundle());
});

test.describe('The screens of the BitBox02 simulators', () => {
  test('are read in order with values over several lines', () => {
    const output = [
      'some log',
      'CONFIRM SCREEN START',
      'TITLE: Register',
      'BODY: 2-of-3',
      'Bitcoin multisig',
      'CONFIRM SCREEN END',
      'CONFIRM TRANSACTION ADDRESS SCREEN START',
      'AMOUNT: 0.5 TBTC',
      'ADDRESS: bcrt1q',
      'CONFIRM TRANSACTION ADDRESS SCREEN END',
      'CONFIRM TRANSACTION FEE SCREEN START',
      'AMOUNT: 0.5 TBTC',
      'FEE: 0.1 TBTC',
      'CONFIRM TRANSACTION FEE SCREEN END',
      'STATUS SCREEN START',
      'TITLE: Transaction',
      'signed',
      'STATUS SCREEN END',
      '',
    ].join('\n');
    expect(readScreens(output)).toEqual([
      { type: 'confirm', fields: { TITLE: 'Register', BODY: '2-of-3\nBitcoin multisig' } },
      { type: 'address', fields: { AMOUNT: '0.5 TBTC', ADDRESS: 'bcrt1q' } },
      { type: 'fee', fields: { AMOUNT: '0.5 TBTC', FEE: '0.1 TBTC' } },
      { type: 'status', fields: { TITLE: 'Transaction\nsigned' } },
    ]);
    expect(readScreens('')).toEqual([]);
  });

  for (const [what, lines, error] of [
    ['an unknown screen', ['FUTURE SCREEN START'], 'unknown screen "FUTURE SCREEN START"'],
    ['a screen without its end', ['STATUS SCREEN START', 'TITLE: a'], 'STATUS screen has no end'],
    ['an end without a start', ['STATUS SCREEN END'], 'STATUS screen ends without its start'],
    ['a screen inside another', ['CONFIRM SCREEN START', 'STATUS SCREEN START'], 'STATUS screen starts inside CONFIRM'],
    ['a missing field', ['CONFIRM SCREEN START', 'TITLE: a', 'CONFIRM SCREEN END'], 'CONFIRM screen: BODY is missing'],
    [
      'text before the first field',
      ['STATUS SCREEN START', 'x', 'STATUS SCREEN END'],
      'STATUS screen: "x" stands before its first field',
    ],
  ] as const) {
    test(`${what} is an error`, () => {
      expect(() => readScreens(lines.join('\n'))).toThrow(error);
    });
  }

  test('a display shows what was added since it was last read, once the output rests', async ({}, testInfo) => {
    const file = testInfo.outputPath('a.log');
    const status = (title: string) => `STATUS SCREEN START\nTITLE: ${title}\nSTATUS SCREEN END\n`;
    fs.writeFileSync(file, status('before'));
    const display = new Display('a', path.dirname(file));
    expect(await display.shown()).toEqual([]);
    fs.appendFileSync(file, 'STATUS SCREEN START\n');
    const shown = display.shown();
    // The rest of the screen comes while the display is read.
    setTimeout(() => fs.appendFileSync(file, 'TITLE: one\nSTATUS SCREEN END\n'), 100);
    expect(await shown).toEqual([{ type: 'status', fields: { TITLE: 'one' } }]);
    fs.appendFileSync(file, status('two'));
    expect(await display.shown()).toEqual([{ type: 'status', fields: { TITLE: 'two' } }]);
  });
});

test.describe('The 2-of-3 account of the BitBox02 cases', () => {
  const keys: AccountKey[] = [
    { fingerprint: '00000003', xpub: 'tpubC' },
    { fingerprint: '00000001', xpub: 'tpubA' },
    { fingerprint: '00000002', xpub: 'tpubB' },
  ];

  test('has one descriptor whatever the order of its keys', () => {
    const descriptor = multisigDescriptor('rbtc', keys);
    expect(descriptor.split('#')[0]).toBe(
      'wsh(sortedmulti(2,[00000001/48h/1h/0h/2h]tpubA/<0;1>/*,[00000002/48h/1h/0h/2h]tpubB/<0;1>/*,' +
        '[00000003/48h/1h/0h/2h]tpubC/<0;1>/*))',
    );
    expect(descriptor).toBe(withDescriptorChecksum(descriptor.split('#')[0]));
    expect(multisigDescriptor('rbtc', [...keys].reverse())).toBe(descriptor);
    expect(multisigDescriptor('btc', keys, '1')).toContain('[00000001/48h/0h/0h/2h]tpubA/1/*,');
    expect(inOrder([keys[1], keys[1]])).toEqual([keys[1], keys[1]]);
  });

  test('names the key of the device in the order it is given', () => {
    expect(multisigScriptConfig(keys, keys[2])).toEqual({
      multisig: { threshold: 2, xpubs: ['tpubC', 'tpubA', 'tpubB'], ourXpubIndex: 2, scriptType: 'p2wsh' },
    });
    expect(() => multisigScriptConfig(keys, { fingerprint: '4', xpub: 'tpubD' })).toThrow(
      'the device holds no key of the account',
    );
  });

  test('finds the signer of a message, and the key below an account key', async () => {
    const account = ethers.utils.HDNode.fromMnemonic(PUBLISHED_TEST_MNEMONIC).derivePath(`m/84'/1'/0'`);
    const signer = account.derivePath('0/0');
    const message = 'DFX Web Wallet key proof';
    const prefixed = Buffer.from(`\x18Bitcoin Signed Message:\n${String.fromCharCode(message.length)}${message}`);
    const digest = ethers.utils.sha256(ethers.utils.sha256(prefixed));
    const { r, s, recoveryParam } = new ethers.utils.SigningKey(signer.privateKey).signDigest(digest);
    const signature = { sig: [...ethers.utils.arrayify(ethers.utils.concat([r, s]))], recid: recoveryParam };
    const below = publicKeyBelow(regtestAccountTpub(PUBLISHED_TEST_MNEMONIC), '0/0');
    expect(below).toBe(signer.publicKey);
    expect(messageSigner(message, signature)).toBe(below);
    expect(messageSigner(`${message}.`, signature)).not.toBe(below);
    expect(() => messageSigner('x'.repeat(253), signature)).toThrow('a longer message has another length prefix');
  });

  test('a stranger brings a new key every time', () => {
    const [one, two] = [strangerKey('btc', (xpub) => xpub), strangerKey('rbtc', testnetPublicKey)];
    expect(one.xpub).toMatch(/^xpub/);
    expect(two.xpub).toMatch(/^tpub/);
    expect(one.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(one.fingerprint).not.toBe(two.fingerprint);
  });

  test("the published test seed has the fingerprint of the maker's tests", () => {
    expect(mnemonicFingerprint(PUBLISHED_TEST_MNEMONIC)).toBe('4c00739d');
    expect(simulator('a')).toEqual({ host: 'bitbox02-a', port: 15424 });
  });
});
