/**
 * Unit test of the explorer check of the Waystone DEV acceptance (fixtures/waystone-triple-witness.ts), with which
 * waystone-dev.acceptance.ts proves from the public explorer's answers that each payment of the two wallets is a spend of
 * the triple key of the wallet profile of waystone.info (https://waystone.info/standard/). It needs no stack, no browser,
 * no network and no live transaction, so it runs in the project `coverage-gate` with the light checks
 * (playwright.config.ts) as well as in a full run.
 *
 * Covered: the values of the check are those of the pinned copy of the standard; an exact triple input passes, with one input and with up to eight; every component of a wrong size, another
 * key type (also the leaves of the earlier generations), a secp521r1 key or signature without its header byte, another
 * sighash, another control block, a witness of another length (an alternative path, an annex), a script the address does
 * not commit to, a spent output of another address or kind, a wrong fee, amount or extra output, and a grant paid twice
 * or from the address itself are refused.
 */

import { expect, test } from '@playwright/test';
import { waystoneStandard } from './fixtures/waystone-standard';
import {
  grantProblems,
  P2MR_SCRIPT_PUBKEY_PREFIX,
  TRIPLE_CONTROL_BLOCK,
  TRIPLE_KEY_TYPE,
  TRIPLE_LEAF_TAG,
  TRIPLE_LEAF_VERSION,
  TRIPLE_PUBLIC_KEY_BYTES,
  TRIPLE_SCRIPT_BYTES,
  TRIPLE_SCRIPT_PREFIX,
  TRIPLE_SIGNATURE_BYTES,
  TRIPLE_WITNESS,
  tripleInputProblems,
  tripleProgram,
  triplePaymentProblems,
  type ExplorerTx,
} from './fixtures/waystone-triple-witness';

const FROM = 'bcrt1zfromaddress';
const TO = 'bcrt1ztoaddress';

const bytes = (count: number, byte: string) => byte.repeat(count);

/** A script of the drafts: OP_PUSHDATA1 147, key type 43, secp256k1 (32), secp521r1 (66), SHRINCS (48), OP_CHECKSIG. */
function tripleScript(fill = '11', header = '0a'): string {
  return `4c9343${bytes(32, fill)}${header}${bytes(65, '22')}${bytes(48, '33')}ac`;
}

/** A signature of the drafts: BIP 340 (64) || secp521r1 Schnorr (131) || SHRINCS stateless (5777) || 01. */
function tripleSignature(header = '1b'): string {
  return `${bytes(64, '44')}${header}${bytes(130, '55')}${bytes(5777, '66')}01`;
}

function input(patch: { witness?: string[]; script?: string; address?: string; spk?: string; value?: number } = {}) {
  const script = patch.script ?? tripleScript();
  return {
    txid: 'aa'.repeat(32),
    vout: 0,
    witness: patch.witness ?? [tripleSignature(), script, TRIPLE_CONTROL_BLOCK],
    prevout: {
      scriptpubkey: patch.spk ?? `5220${tripleProgram(tripleScript())}`,
      scriptpubkey_address: patch.address ?? FROM,
      value: patch.value ?? 10_000,
    },
  };
}

function payment(
  inputs = [input()],
  vout = [
    { scriptpubkey: '5220', scriptpubkey_address: TO, value: 3_000 },
    { scriptpubkey: '5220', scriptpubkey_address: FROM, value: inputs.length * 10_000 - 3_000 - 1_000 },
  ],
): ExplorerTx {
  return { txid: 'bb'.repeat(32), vin: inputs, vout };
}

test.describe('the triple witness of a Waystone payment, read from the explorer', () => {
  test('the contract sizes', () => {
    expect(TRIPLE_SIGNATURE_BYTES).toBe(5973);
    expect(TRIPLE_SCRIPT_BYTES).toBe(150);
    expect(TRIPLE_PUBLIC_KEY_BYTES).toBe(147);
    expect(Number.parseInt(tripleScript().slice(4, 6), 16)).toBe(TRIPLE_KEY_TYPE);
    expect(tripleScript().length / 2).toBe(150);
    expect(tripleSignature().length / 2).toBe(5973);
  });

  test('the values of the check are those of the pinned waystone.info standard', () => {
    const { output, merkle, leafVersion, components, shrincs, keyTypes, walletProfile } = waystoneStandard();
    expect(P2MR_SCRIPT_PUBKEY_PREFIX).toBe(output.scriptPubKeyPrefix);
    expect(TRIPLE_LEAF_TAG).toBe(merkle.leafTag);
    expect(TRIPLE_WITNESS).toEqual(walletProfile.witness);
    expect(walletProfile.annex).toBe('none');
    expect(TRIPLE_KEY_TYPE).toBe(Number(walletProfile.keyType));
    expect(TRIPLE_LEAF_VERSION).toBe(Number(leafVersion));
    expect(TRIPLE_CONTROL_BLOCK).toBe(walletProfile.controlBlock);
    expect(TRIPLE_SCRIPT_BYTES).toBe(walletProfile.scriptBytes);
    expect(TRIPLE_SCRIPT_PREFIX).toBe(`${walletProfile.scriptPrefix}${walletProfile.keyType.slice(2)}`);
    const keyType = keyTypes.find(({ id }) => id === walletProfile.keyType);
    expect(TRIPLE_PUBLIC_KEY_BYTES).toBe(keyType?.publicKeyBytes);
    expect(TRIPLE_SIGNATURE_BYTES).toBe(keyType?.signatureBytes);
    // The parts this file builds its keys and signatures of, in their order.
    expect(components.map(({ publicKeyBytes }) => publicKeyBytes)).toEqual([32, 66, 48]);
    expect(components.map(({ signatureBytes }) => signatureBytes ?? shrincs.statelessSignatureBytes)).toEqual([
      64, 131, 5777,
    ]);
    // The check itself takes an input built of the standard's own prefix, suffix, control block and hash type.
    const script = `${walletProfile.scriptPrefix}${tripleScript().slice(4, -2)}${walletProfile.scriptSuffix}`;
    const signature = `${tripleSignature().slice(0, -2)}${walletProfile.hashType.slice(2)}`;
    const spk = `${output.scriptPubKeyPrefix}${tripleProgram(script)}`;
    const witness = [signature, script, walletProfile.controlBlock];
    expect(tripleInputProblems(input({ witness, spk }), FROM)).toEqual([]);
  });

  test('accepts an exact triple input and a payment with its change and a fee of 1000 sats', () => {
    expect(tripleInputProblems(input(), FROM)).toEqual([]);
    expect(
      triplePaymentProblems(payment(), { from: FROM, to: TO, amountSats: 3_000, feeSats: 1_000, inputs: 1 }),
    ).toEqual([]);
  });

  for (const count of [2, 3, 4, 5, 6, 7, 8]) {
    test(`accepts ${count} triple inputs, each with its own 5973-byte signature`, () => {
      const inputs = Array.from({ length: count }, () => input());
      const tx = payment(inputs);
      expect(
        triplePaymentProblems(tx, { from: FROM, to: TO, amountSats: 3_000, feeSats: 1_000, inputs: count }),
      ).toEqual([]);
      const witnessBytes = tx.vin.reduce((sum, vin) => sum + (vin.witness ?? []).join('').length / 2, 0);
      expect(witnessBytes).toBe(count * (5973 + 150 + 1));
    });
  }

  test('a payment without the change output (all coins spent) passes', () => {
    const tx = payment([input()], [{ scriptpubkey: '5220', scriptpubkey_address: TO, value: 9_000 }]);
    expect(triplePaymentProblems(tx, { from: FROM, to: TO, amountSats: 9_000, feeSats: 1_000 })).toEqual([]);
  });

  const wrongWitness: [string, string[], string][] = [
    [
      'BIP 340 part one byte short',
      [`${bytes(63, '44')}1b${bytes(130, '55')}${bytes(5777, '66')}01`, tripleScript(), 'c2'],
      'the signature has 5972 bytes',
    ],
    [
      'secp521r1 part one byte long',
      [`${bytes(64, '44')}1b${bytes(131, '55')}${bytes(5777, '66')}01`, tripleScript(), 'c2'],
      'the signature has 5974 bytes',
    ],
    [
      'SHRINCS stateful size (no stateless signature)',
      [`${bytes(64, '44')}1b${bytes(130, '55')}${bytes(548, '66')}01`, tripleScript(), 'c2'],
      'the signature has 744 bytes',
    ],
    [
      'the SHRINCS part missing',
      [`${bytes(64, '44')}1b${bytes(130, '55')}01`, tripleScript(), 'c2'],
      'the signature has 196 bytes',
    ],
    [
      'a secp521r1 signature without the header byte of the draft',
      [tripleSignature('01'), tripleScript(), 'c2'],
      'the secp521r1 signature has no header byte',
    ],
    ['another sighash', [`${tripleSignature().slice(0, -2)}81`, tripleScript(), 'c2'], 'not SIGHASH_ALL'],
    [
      'the control block of the earlier generations',
      [tripleSignature(), tripleScript(), 'c3'],
      'the control block is c3',
    ],
    [
      'a control block with a path',
      [tripleSignature(), tripleScript(), `c2${bytes(32, '77')}`],
      'the control block is c2',
    ],
    ['two elements', [tripleSignature(), tripleScript()], 'the witness has 2 elements'],
    ['an annex', [tripleSignature(), tripleScript(), 'c2', '50aa'], 'the witness has 4 elements'],
    ['upper-case hex', [tripleSignature(), tripleScript().toUpperCase(), 'C2'], 'no lower-case hex'],
  ];
  for (const [name, witness, problem] of wrongWitness) {
    test(`refuses a witness with ${name}`, () => {
      expect(tripleInputProblems(input({ witness }), FROM).join('; ')).toContain(problem);
    });
  }

  for (const header of ['08', '09', '0a', '0b']) {
    test(`accepts the secp521r1 key header ${header} of the draft`, () => {
      const script = tripleScript('11', header);
      expect(tripleInputProblems(input({ script, spk: `5220${tripleProgram(script)}` }), FROM)).toEqual([]);
    });
  }

  test('refuses another key type, also the leaves of the earlier generations, and a script without OP_CHECKSIG', () => {
    // The triple key of the DFX test network v2: the same length, its own key version and an x-only secp521r1 key.
    const earlierTriple = `4c93a7${bytes(32, '11')}01${bytes(65, '22')}${bytes(48, '33')}ac`;
    const earlier = tripleInputProblems(input({ script: earlierTriple }), FROM).join('; ');
    expect(earlier).toContain('key type 0x43');
    expect(earlier).toContain('the secp521r1 key has no header byte');
    // A standalone secp521r1 key (key type 0x02) of the drafts, far shorter than the triple script.
    const singleKey = `43020a${bytes(65, '22')}ac`;
    const single = tripleInputProblems(input({ script: singleKey }), FROM).join('; ');
    expect(single).toContain('the script has 69 bytes');
    expect(single).toContain('key type 0x43');
    const xOnlyKey = tripleScript('11', '01');
    expect(tripleInputProblems(input({ script: xOnlyKey, spk: `5220${tripleProgram(xOnlyKey)}` }), FROM)).toEqual([
      'the secp521r1 key has no header byte of the draft',
    ]);
    const noChecksig = `${tripleScript().slice(0, -2)}ad`;
    expect(tripleInputProblems(input({ script: noChecksig }), FROM).join('; ')).toContain('OP_CHECKSIG');
  });

  test('refuses a script the address does not commit to', () => {
    const otherKeys = tripleScript('99');
    expect(tripleInputProblems(input({ script: otherKeys }), FROM)).toEqual([
      'the address does not commit to the script',
    ]);
  });

  test('refuses a spent output of another address or kind, and an unknown one', () => {
    expect(tripleInputProblems(input({ address: TO }), FROM)).toEqual(['the spent output is not the wallet address']);
    expect(tripleInputProblems(input({ spk: `5120${'00'.repeat(32)}` }), FROM)).toEqual([
      'the spent output is no P2MR output',
    ]);
    expect(tripleInputProblems({ ...input(), prevout: null }, FROM)).toEqual(['the spent output is unknown']);
  });

  test('refuses a wrong input count, fee, amount, destination or an extra output', () => {
    const base = { from: FROM, to: TO, amountSats: 3_000, feeSats: 1_000 };
    expect(triplePaymentProblems(payment(), { ...base, inputs: 2 }).join('; ')).toContain('1 inputs, not 2');
    expect(triplePaymentProblems(payment(), { ...base, feeSats: 500 }).join('; ')).toContain('the fee is 1000 sats');
    expect(triplePaymentProblems(payment(), { ...base, amountSats: 2_000 }).join('; ')).toContain('exactly 2000 sats');
    const extra = payment(
      [input()],
      [
        { scriptpubkey: '5220', scriptpubkey_address: TO, value: 3_000 },
        { scriptpubkey: '5220', scriptpubkey_address: 'bcrt1zthird', value: 5_000 },
        { scriptpubkey: '5220', scriptpubkey_address: FROM, value: 1_000 },
      ],
    );
    expect(triplePaymentProblems(extra, base).join('; ')).toContain('neither the destination nor the change');
    expect(triplePaymentProblems({ ...payment(), vin: [] }, base).join('; ')).toContain('no input');
    // One bad input among good ones names its index.
    const mixed = payment([input(), input({ witness: [tripleSignature(), tripleScript(), 'c3'] })]);
    expect(triplePaymentProblems(mixed, base).join('; ')).toContain('input 1: the control block is c3');
  });

  test('a welcome grant pays the address exactly 10000 sats once, from the operator', () => {
    const operator = { ...input({ address: 'bcrt1zoperator' }) };
    const grant: ExplorerTx = {
      txid: 'cc'.repeat(32),
      vin: [operator],
      vout: [
        { scriptpubkey: '5220', scriptpubkey_address: FROM, value: 10_000 },
        { scriptpubkey: '5220', scriptpubkey_address: 'bcrt1zoperator', value: 50_000 },
      ],
    };
    expect(grantProblems(grant, FROM, 10_000)).toEqual([]);
    expect(grantProblems(grant, FROM, 20_000).join('; ')).toContain('exactly 20000 sats');
    const twice = {
      ...grant,
      vout: [...grant.vout, { scriptpubkey: '5220', scriptpubkey_address: FROM, value: 10_000 }],
    };
    expect(grantProblems(twice, FROM, 10_000).join('; ')).toContain('in one output');
    const fromSelf = { ...grant, vin: [input()] };
    expect(grantProblems(fromSelf, FROM, 10_000)).toEqual(['the grant spends coins of the address itself']);
  });
});
