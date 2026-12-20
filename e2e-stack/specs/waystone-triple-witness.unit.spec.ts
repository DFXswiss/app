/**
 * Unit test of the explorer check of the Waystone DEV acceptance (fixtures/waystone-triple-witness.ts), with which
 * waystone-dev.acceptance.ts proves from the public explorer's answers that each payment of the two wallets is a spend of
 * the triple identity of DFX test network v2 (secp256k1 + P-521 + SHRINCS stateless, key version 0xa7, 5973-byte
 * signature). It needs no stack, no browser, no network and no live transaction, so it runs in the project
 * `coverage-gate` with the light checks (playwright.config.ts) as well as in a full run.
 *
 * Covered: an exact triple input passes, with one input and with up to eight; every component of a wrong size, another
 * key version (also the earlier single-key P-521 leaf), another sighash, another control block, a witness of another
 * length (an alternative path, an annex), a script the address does not commit to, a spent output of another address or
 * kind, a wrong fee, amount or extra output, and a grant paid twice or from the address itself are refused.
 */

import { expect, test } from '@playwright/test';
import {
  grantProblems,
  TRIPLE_CONTROL_BLOCK,
  TRIPLE_SCRIPT_BYTES,
  TRIPLE_SIGNATURE_BYTES,
  tripleInputProblems,
  tripleProgram,
  triplePaymentProblems,
  type ExplorerTx,
} from './fixtures/waystone-triple-witness';

const FROM = 'bcrt1zfromaddress';
const TO = 'bcrt1ztoaddress';

const bytes = (count: number, byte: string) => byte.repeat(count);

/** A script of the contract: OP_PUSHDATA1 147, key version a7, k1 (32), P-521 (66), SHRINCS (48), OP_CHECKSIG. */
function tripleScript(fill = '11'): string {
  return `4c93a7${bytes(32, fill)}${bytes(66, '22')}${bytes(48, '33')}ac`;
}

/** A signature of the contract: BIP340 (64) || P-521 Schnorr (131) || SHRINCS stateless (5777) || 01. */
function tripleSignature(): string {
  return `${bytes(64, '44')}${bytes(131, '55')}${bytes(5777, '66')}01`;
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
    expect(tripleScript().length / 2).toBe(150);
    expect(tripleSignature().length / 2).toBe(5973);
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
      'BIP340 part one byte short',
      [`${bytes(63, '44')}${bytes(131, '55')}${bytes(5777, '66')}01`, tripleScript(), 'c3'],
      'the signature has 5972 bytes',
    ],
    [
      'P-521 part one byte long',
      [`${bytes(64, '44')}${bytes(132, '55')}${bytes(5777, '66')}01`, tripleScript(), 'c3'],
      'the signature has 5974 bytes',
    ],
    [
      'SHRINCS stateful size (no stateless signature)',
      [`${bytes(64, '44')}${bytes(131, '55')}${bytes(324, '66')}01`, tripleScript(), 'c3'],
      'the signature has 520 bytes',
    ],
    [
      'the SHRINCS part missing',
      [`${bytes(64, '44')}${bytes(131, '55')}01`, tripleScript(), 'c3'],
      'the signature has 196 bytes',
    ],
    ['another sighash', [`${tripleSignature().slice(0, -2)}81`, tripleScript(), 'c3'], 'not SIGHASH_ALL'],
    ['another control block', [tripleSignature(), tripleScript(), 'c2'], 'the control block is c2'],
    [
      'a control block with a path',
      [tripleSignature(), tripleScript(), `c3${bytes(32, '77')}`],
      'the control block is c3',
    ],
    ['two elements', [tripleSignature(), tripleScript()], 'the witness has 2 elements'],
    ['an annex', [tripleSignature(), tripleScript(), 'c3', '50aa'], 'the witness has 4 elements'],
    ['upper-case hex', [tripleSignature().toUpperCase(), tripleScript(), 'c3'], 'no lower-case hex'],
  ];
  for (const [name, witness, problem] of wrongWitness) {
    test(`refuses a witness with ${name}`, () => {
      expect(tripleInputProblems(input({ witness }), FROM).join('; ')).toContain(problem);
    });
  }

  test('refuses another key version, also the earlier single-key P-521 leaf, and a script without OP_CHECKSIG', () => {
    const otherVersion = `4c93a6${tripleScript().slice(6)}`;
    expect(tripleInputProblems(input({ script: otherVersion }), FROM).join('; ')).toContain('key version 0xa7');
    // The earlier stable identity: one x-only P-521 key in its own leaf, far shorter than the triple script.
    const singleP521 = `4c43${bytes(67, '22')}ac`;
    const single = tripleInputProblems(input({ script: singleP521 }), FROM).join('; ');
    expect(single).toContain('the script has 70 bytes');
    expect(single).toContain('key version 0xa7');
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
    const mixed = payment([input(), input({ witness: [tripleSignature(), tripleScript(), 'c2'] })]);
    expect(triplePaymentProblems(mixed, base).join('; ')).toContain('input 1: the control block is c2');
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
