/**
 * What a BitBox02 and the maker's library do, shown with the maker's firmware simulators (compose.yml, bitbox02-*): the
 * proofs of docs/own-key-wallets.md, section 8.2, whose numbers the titles carry. The page is one of the harness
 * (fixtures/bitbox02-page.ts) that runs the library alone, without the app's code. The proofs run on
 * `@bitboxswiss/bitbox-api`, which the signers of the wallet use; the last case shows the limit of its predecessor
 * `bitbox-api`, which the BitBox02 sign-in of the main app uses and on which proof 11 failed. Proof 1 is the first
 * BitBox02 case of hardware-wallet.spec.ts, on the app's own page.
 *
 * Owns no route. Every case prints what it saw as `proof <number>: …`, so the output of a run is the evidence.
 */
import { randomBytes } from 'crypto';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { regtestAccountTpub, testnetPublicKey, withDescriptorChecksum } from './fixtures/bip84';
import { installBitBox02Hid } from './fixtures/bitbox02-hid';
import {
  inOrder,
  messageSigner,
  multisigDescriptor,
  multisigPath,
  multisigScriptConfig,
  publicKeyBelow,
  strangerKey,
  type AccountKey,
  type Coin,
} from './fixtures/bitbox02-multisig';
import { BitBox02Page, bytes, type Library, type Outcome } from './fixtures/bitbox02-page';
import type { BitBox02Relay } from './fixtures/bitbox02-relay';
import type { Screen } from './fixtures/bitbox02-screens';
import {
  Display,
  PUBLISHED_TEST_MNEMONIC,
  simulator,
  SUPPORTED_FIRMWARE,
  UNSUPPORTED_FIRMWARE,
  type SimulatorName,
} from './fixtures/bitbox02-simulators';
import { bitcoinRpc, mineBlocks, payTo, receivedSats, receiverAddress, SATS_PER_BTC } from './fixtures/regtest';

/** The framing opcode that resets the firmware's session (firmware 9.28.0 and later). */
const SESSION_RESET = 0x03;

const evidence = (proof: number, seen: unknown): void => console.log(`proof ${proof}: ${JSON.stringify(seen)}`);

const withoutSpaces = (text: string): string => text.replace(/\s/g, '');

/** The amount of a screen, for example `0.01000000 RBTC`, in sats. */
const sats = (amount: string): number => Math.round(Number.parseFloat(amount) * SATS_PER_BTC);

const bodies = (screens: Screen[]): string[] =>
  screens.filter(({ type }) => type === 'confirm').map(({ fields }) => fields.BODY);

/** The three keys as a registration shows them: number of the cosigner and its key. */
const cosigners = (screens: Screen[]): string[] =>
  bodies(screens).flatMap((body) => {
    const shown = /^Cosigner (\d)\/3[^:]*:\s*([\s\S]+)$/.exec(body);
    return shown ? [`${shown[1]} ${withoutSpaces(shown[2])}`] : [];
  });

class Desk {
  private constructor(
    readonly relay: BitBox02Relay,
    readonly device: BitBox02Page,
  ) {}

  static async open(page: Page, library?: Library): Promise<Desk> {
    const relay = await installBitBox02Hid(page);
    return new Desk(relay, await BitBox02Page.open(page, library));
  }

  /** Connects the page to one simulator, as a person moves the one cable, and answers its display. */
  async connect(name: SimulatorName): Promise<Display> {
    const display = new Display(name);
    this.relay.plugIn(simulator(name));
    await this.device.connect();
    await display.shown();
    return display;
  }

  /** The key of the connected device in a 2-of-3 account. */
  async accountKey(coin: Coin): Promise<AccountKey> {
    return {
      fingerprint: await this.device.call<string>('rootFingerprint'),
      xpub: await this.device.call<string>(
        'btcXpub',
        coin,
        multisigPath(coin),
        coin === 'btc' ? 'xpub' : 'tpub',
        false,
      ),
    };
  }

  /** The keys of the devices a, b and c, in that order. */
  async accountKeys(coin: Coin): Promise<AccountKey[]> {
    const keys: AccountKey[] = [];
    for (const name of ['a', 'b', 'c'] as const) {
      await this.connect(name);
      keys.push(await this.accountKey(coin));
    }
    return keys;
  }

  /** Registers the account on the connected device under the name the wallet gives it (MS-3). */
  async register(coin: Coin, keys: AccountKey[], own: AccountKey, name = accountName(coin, keys)): Promise<void> {
    const config = multisigScriptConfig(keys, own);
    await this.device.call('btcRegisterScriptConfig', coin, config, multisigPath(coin), 'autoXpubTpub', name);
  }

  /**
   * Asks the connected device to sign `message` and holds the request back, after `passing` requests of it went
   * through: with none the device has not seen it, with one it has begun and cannot end.
   */
  async beginHeld(message: string, passing = 0): Promise<() => Promise<Outcome>> {
    this.relay.hold(passing);
    const passedBefore = this.relay.passed;
    const outcome = await this.device.begin(
      'btcSignMessage',
      'rbtc',
      { scriptConfig: { simpleType: 'p2wpkh' }, keypath: `m/84'/1'/0'/0/0` },
      bytes(message),
    );
    await this.relay.requestHeld();
    if (passing > 0) expect(this.relay.passed).toBeGreaterThan(passedBefore);
    else expect(this.relay.passed).toBe(passedBefore);
    return outcome;
  }
}

const accountName = (coin: Coin, keys: AccountKey[]): string =>
  `DFX Multisig ${multisigDescriptor(coin, keys).split('#')[1]}`;

/** The message of a proof (POP-2) for a descriptor with its checksum. */
const proofMessage = (descriptor: string): string =>
  `DFX Web Wallet key proof ${descriptor.split('#')[1]} ${randomBytes(16).toString('hex')}`;

test.describe('A BitBox02 firmware simulator', () => {
  let desk: Desk;

  test.beforeEach(async ({ page }) => {
    test.setTimeout(180_000);
    desk = await Desk.open(page);
  });

  test('proof 2: the devices hold different seeds, on the firmware each one is pinned to', async () => {
    const seen: Record<string, { firmware: string; fingerprint: string }> = {};
    for (const name of ['a', 'b', 'c', 'd', 'old'] as const) {
      await desk.connect(name);
      seen[name] = {
        firmware: await desk.device.call<string>('version'),
        fingerprint: await desk.device.call<string>('rootFingerprint'),
      };
    }
    evidence(2, seen);
    const { old, ...supported } = seen;
    expect(new Set(Object.values(supported).map(({ fingerprint }) => fingerprint)).size).toBe(4);
    for (const { firmware } of Object.values(supported)) expect(firmware).toBe(SUPPORTED_FIRMWARE);
    expect(old.firmware).toBe(UNSUPPORTED_FIRMWARE);
    // Both with the published test seed, so it is the seed the fingerprint names and not the instance.
    expect(old.fingerprint).toBe(seen.a.fingerprint);
  });

  test("proof 3: the device shows the message of a key proof and signs it with its keys below m/84' and m/48'", async () => {
    const display = await desk.connect('a');
    const fingerprint = await desk.device.call<string>('rootFingerprint');
    const single = await desk.device.call<string>('btcXpub', 'rbtc', `m/84'/1'/0'`, 'tpub', false);
    expect(single).toBe(regtestAccountTpub(PUBLISHED_TEST_MNEMONIC));
    const multisig = await desk.accountKey('rbtc');
    const others = [strangerKey('rbtc', testnetPublicKey), strangerKey('rbtc', testnetPublicKey)];
    await display.shown();

    for (const { account, key, descriptor } of [
      {
        account: `m/84'/1'/0'`,
        key: single,
        descriptor: withDescriptorChecksum(`wpkh([${fingerprint}/84h/1h/0h]${single}/<0;1>/*)`),
      },
      {
        account: multisigPath('rbtc'),
        key: multisig.xpub,
        descriptor: multisigDescriptor('rbtc', [multisig, ...others]),
      },
    ]) {
      const message = proofMessage(descriptor);
      const signature = await desk.device.call<{ sig: number[]; recid: number }>(
        'btcSignMessage',
        'rbtc',
        { scriptConfig: { simpleType: 'p2wpkh' }, keypath: `${account}/0/0` },
        bytes(message),
      );
      const screens = await display.shown();
      evidence(3, { account, message, screens });
      expect(bodies(screens).some((body) => body.includes(message))).toBe(true);
      expect(messageSigner(message, signature)).toBe(publicKeyBelow(key, '0/0'));
    }
  });

  test('proof 4: two devices sign a payment of the 2-of-3 account, and the node accepts and mines it', async () => {
    const keys = await desk.accountKeys('rbtc');
    const descriptor = multisigDescriptor('rbtc', keys);
    const wallet = `e2e-bitbox02-${randomBytes(4).toString('hex')}`;
    // No private keys, blank: the node knows the account by its public keys only.
    await bitcoinRpc('createwallet', [wallet, true, true]);
    const imported = await bitcoinRpc<{ success: boolean }[]>(
      'importdescriptors',
      [[{ desc: descriptor, active: true, timestamp: 'now', range: [0, 20] }]],
      wallet,
    );
    expect(imported.map(({ success }) => success)).toEqual([true]);
    await payTo(await bitcoinRpc<string>('getnewaddress', ['', 'bech32'], wallet), 5_000_000);
    await mineBlocks();

    const recipient = await receiverAddress();
    const amount = 1_234_567;
    const funded = await bitcoinRpc<{ psbt: string; fee: number; changepos: number }>(
      'walletcreatefundedpsbt',
      [[], [{ [recipient]: amount / SATS_PER_BTC }], 0, { fee_rate: 5 }, true],
      wallet,
    );
    expect(funded.changepos).toBeGreaterThanOrEqual(0);
    const fee = Math.round(funded.fee * SATS_PER_BTC);
    const { tx } = await bitcoinRpc<{ tx: { vout: { scriptPubKey: { address: string } }[] } }>('decodepsbt', [
      funded.psbt,
    ]);
    const change = tx.vout[funded.changepos].scriptPubKey.address;

    const signed: string[] = [];
    for (const [index, name] of (['a', 'b'] as const).entries()) {
      const display = await desk.connect(name);
      await desk.register('rbtc', inOrder(keys), keys[index]);
      await display.shown();
      signed.push(
        await desk.device.call<string>(
          'btcSignPSBT',
          'rbtc',
          funded.psbt,
          { scriptConfig: multisigScriptConfig(inOrder(keys), keys[index]), keypath: multisigPath('rbtc') },
          'default',
        ),
      );
      const screens = await display.shown();
      evidence(4, { device: name, recipient, amount, fee, change, screens });
      // One recipient and one fee, and no screen of any type names the change output.
      const texts = screens.flatMap(({ fields }) => Object.values(fields));
      expect(texts.filter((text) => withoutSpaces(text).includes(change) || /change/i.test(text))).toEqual([]);
      const recipients = screens.filter(({ type }) => type === 'address');
      expect(recipients.map(({ fields }) => withoutSpaces(fields.ADDRESS))).toEqual([recipient]);
      expect(sats(recipients[0].fields.AMOUNT)).toBe(amount);
      const fees = screens.filter(({ type }) => type === 'fee');
      expect(fees.map(({ fields }) => [sats(fields.AMOUNT), sats(fields.FEE)])).toEqual([[amount + fee, fee]]);
    }

    const combined = await bitcoinRpc<string>('combinepsbt', [signed]);
    const { hex, complete } = await bitcoinRpc<{ hex: string; complete: boolean }>('finalizepsbt', [combined]);
    expect(complete).toBe(true);
    const txid = await bitcoinRpc<string>('sendrawtransaction', [hex]);
    await mineBlocks();
    expect(await receivedSats(recipient, 1)).toBe(amount);
    evidence(4, { txid, mined: true });
  });

  test.fixme('proof 6: a device whose user refuses a prompt', async () => {
    // Open: a published simulator confirms every prompt by itself, and nothing the harness could reach is known that
    // makes it refuse one (docs/own-key-wallets.md, section 8.2, proof 6).
  });

  for (const coin of ['btc', 'rbtc'] as const) {
    test(`proof 7: a registration shows the threshold and the three keys, and reading a key shows nothing (${coin})`, async () => {
      const keys = await desk.accountKeys(coin);
      const written = inOrder(keys);
      const display = await desk.connect('a');
      await desk.accountKey(coin);
      await desk.register(coin, written, keys[0]);
      // Read together: a screen of the reading would stand before those of the registration.
      const screens = await display.shown();
      evidence(7, { coin, descriptor: multisigDescriptor(coin, keys), screens });
      expect(bodies(screens)[0]).toContain('2-of-3');
      expect(screens[0].fields.BODY).toBe(bodies(screens)[0]);
      expect(bodies(screens)).toContain(accountName(coin, keys));
      expect(cosigners(screens)).toEqual(written.map(({ xpub }, index) => `${index + 1} ${xpub}`));
    });
  }

  test('proof 8: a device knows an account that was registered in another key order under another name', async () => {
    await desk.connect('c');
    const own = await desk.accountKey('rbtc');
    // A key set of its own in every run, so the device cannot hold it already.
    const keys = [own, strangerKey('rbtc', testnetPublicKey), strangerKey('rbtc', testnetPublicKey)];
    const written = inOrder(keys);
    const registered = () =>
      desk.device.call<boolean>(
        'btcIsScriptConfigRegistered',
        'rbtc',
        multisigScriptConfig(written, own),
        multisigPath('rbtc'),
      );
    const before = await registered();
    await desk.register('rbtc', [...written].reverse(), own, 'Another coordinator');
    const after = await registered();
    evidence(8, { before, after });
    expect(before).toBe(false);
    expect(after).toBe(true);
  });

  test('proof 9: a request completes after the relay has held it for longer than a minute', async () => {
    const display = await desk.connect('a');
    const message = proofMessage(multisigDescriptor('rbtc', await desk.accountKeys('rbtc')));
    await desk.connect('a');
    await display.shown();
    const outcome = await desk.beginHeld(message);
    // Longer than the minute section 6.3 of docs/own-key-wallets.md plans as the confirmation lifetime of these stacks
    // (API-15). Today a confirmation lives five minutes there, which this hold does not reach.
    await new Promise((resolve) => setTimeout(resolve, 70_000));
    expect(await outcome()).toBe('waiting');
    expect(await display.shown()).toEqual([]);
    desk.relay.release();
    await expect.poll(outcome).toBe('answered');
    const screens = await display.shown();
    evidence(9, { heldSeconds: 70, screens });
    expect(bodies(screens).some((body) => body.includes(message))).toBe(true);
  });

  test('proof 10: the device shows the address of the account that the node derives', async () => {
    const keys = await desk.accountKeys('rbtc');
    const display = await desk.connect('b');
    await desk.register('rbtc', inOrder(keys), keys[1]);
    await display.shown();
    for (const [chain, index] of [
      ['0', 0],
      ['0', 7],
      ['1', 0],
    ] as const) {
      const [derived] = await bitcoinRpc<string[]>('deriveaddresses', [
        multisigDescriptor('rbtc', keys, chain),
        [index, index],
      ]);
      const answered = await desk.device.call<string>(
        'btcAddress',
        'rbtc',
        `${multisigPath('rbtc')}/${chain}/${index}`,
        multisigScriptConfig(inOrder(keys), keys[1]),
        true,
      );
      const screens = await display.shown();
      evidence(10, { chain, index, derived, screens });
      expect(answered).toBe(derived);
      expect(bodies(screens).map(withoutSpaces)).toContain(derived);
    }
  });

  // The page gives up a request the device has not seen, and one the device has begun and cannot end.
  for (const [state, passing] of [
    ['has not reached the device', 0],
    ['the device has begun', 1],
  ] as const) {
    for (const how of ['unplugged', 'closed by the page'] as const) {
      test(`proof 11: a request that ${state} is given up when the device is ${how}, and the device answers again`, async () => {
        const display = await desk.connect('a');
        const fingerprint = await desk.device.call<string>('rootFingerprint');
        const message = proofMessage(multisigDescriptor('rbtc', [await desk.accountKey('rbtc')]));
        await display.shown();
        const outcome = await desk.beginHeld(message, passing);
        if (how === 'unplugged') desk.relay.unplug();
        else await desk.device.call('close');
        await expect.poll(() => desk.device.closed()).toBe(1);
        // The relay has seen the end of the connection too, so releasing sends nothing of the request on.
        await expect.poll(() => desk.relay.connected).toBe(false);
        desk.relay.release();
        const shownBefore = await display.shown();

        const sentBefore = desk.relay.opcodes.length;
        if (how === 'unplugged') desk.relay.plugIn(simulator('a'));
        await desk.device.connect();
        expect(await desk.device.call<string>('rootFingerprint')).toBe(fingerprint);
        const opcodes = desk.relay.opcodes.slice(sentBefore);
        const shownAfter = await display.shown();
        // The proof only records whether the library resets the firmware's session on the new connection.
        const sessionReset = opcodes.includes(SESSION_RESET);
        evidence(11, { state, how, shownBefore, shownAfter, opcodes, sessionReset, abandoned: await outcome() });
        // Nothing of the abandoned request comes back, neither on the page nor on the display.
        expect(await outcome()).toBe('waiting');
        expect(bodies(shownAfter).filter((body) => body.includes(message))).toEqual([]);
        if (passing === 0) expect(shownBefore).toEqual([]);
        else expect(bodies(shownBefore).some((body) => body.includes(message))).toBe(true);
      });
    }
  }
});

test('limit of bitbox-api 0.13.0, not proof 11: the older library cannot close the connection while a request waits', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const desk = await Desk.open(page, 'bitbox-api');
  await desk.connect('a');
  const outcome = await desk.beginHeld(proofMessage(multisigDescriptor('rbtc', [await desk.accountKey('rbtc')])), 1);
  const refusal = (work: Promise<unknown>) => work.then(() => 'none', String);
  const seen = {
    close: await refusal(desk.device.call('close')),
    reconnect: await refusal(desk.device.connect()),
    deviceOpen: desk.relay.connected,
    closeCallbacks: await desk.device.closed(),
    abandoned: await outcome(),
  };
  console.log(`limit of bitbox-api 0.13.0: ${JSON.stringify(seen)}`);
  expect(seen.close).toContain('recursive use of an object');
  // The device is still open, so the page gets no new connection to it, and the library reports no end of the old one.
  expect(seen.reconnect).toContain('could-not-open');
  expect(seen.deviceOpen).toBe(true);
  expect(seen.closeCallbacks).toBe(0);
  expect(seen.abandoned).toBe('waiting');
});
