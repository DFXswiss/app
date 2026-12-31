import {
  AMOUNT_BELOW_DUST,
  belowDust,
  DUST_LIMIT,
  parseAddress,
  parseRecipient,
  RECIPIENT_INVALID,
  RECIPIENT_LIGHTNING,
  RECIPIENT_REQUEST_INVALID,
  RECIPIENT_REQUEST_UNSUPPORTED,
  RECIPIENT_WRONG_NETWORK,
  recipientDustLimit,
  recipientOf,
  scriptType,
} from '../components/home/wallet/passkey-send-recipient';

// The owner's example: a BIP21 URI of a P2WPKH address with 0.000001 BTC (100 sats, below its 294-sat dust limit).
const FIXTURE_URI = 'bitcoin:bc1q84wf0uejehvl5yd8dgk8sjhqlk2ffu5t82247v?amount=0.000001';
const P2WPKH = 'bc1q84wf0uejehvl5yd8dgk8sjhqlk2ffu5t82247v';
// BIP173/BIP350/Base58 vectors of mainnet.
const P2WSH = 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3';
const P2TR = 'bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297';
const P2PKH = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2';
const P2SH = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
// Other networks.
const TESTNET_P2WPKH = 'tb1qyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zjuhu9x';
const TESTNET_P2TR = 'tb1pyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3q7fyw6k';
const TESTNET_P2PKH = 'mkBg6GwqZ4XdYQ72vTEqiwfgb6T6WRSDm5';
const TESTNET_P2SH = '2MwuwnWHKuPv74ExQ17YvwboZ5yMGwqUamA';
const REGTEST_P2WPKH = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const WAYSTONE_P2MR = 'bcrt1zrnvju7ltqc6tp05kapq2s4flqfr6kvxcs9tlwajpz7drqzxwlzaqws06k7';

const accepted = (input: string, network?: Parameters<typeof parseRecipient>[1]) => {
  const result = parseRecipient(input, network);
  if (!result.ok) throw new Error(`refused ${input}: ${result.error}`);
  return result.recipient;
};
const refusal = (input: string, network?: Parameters<typeof parseRecipient>[1]) => {
  const result = parseRecipient(input, network);
  return result.ok ? undefined : result.error;
};

describe('parseRecipient: BIP21', () => {
  it('takes the bare address and the amount in sats from the owner example', () => {
    expect(accepted(FIXTURE_URI)).toEqual({ address: P2WPKH, type: 'p2wpkh', amount: '100' });
  });

  it('takes the address without an amount', () => {
    expect(accepted(`bitcoin:${P2WPKH}`)).toEqual({ address: P2WPKH, type: 'p2wpkh' });
    expect(accepted(`bitcoin:${P2WPKH}?`)).toEqual({ address: P2WPKH, type: 'p2wpkh' });
  });

  it.each(['BITCOIN', 'Bitcoin', 'bItCoIn'])('reads the scheme %s in any case', (scheme) => {
    expect(accepted(`${scheme}:${P2WPKH}?amount=0.001`)).toEqual({ address: P2WPKH, type: 'p2wpkh', amount: '100000' });
  });

  it('stores the uppercase QR form of a bech32 address in lower case', () => {
    expect(accepted(`BITCOIN:${P2WPKH.toUpperCase()}?amount=0.000001`)).toEqual({
      address: P2WPKH,
      type: 'p2wpkh',
      amount: '100',
    });
    expect(accepted(P2TR.toUpperCase()).address).toBe(P2TR);
  });

  it('trims surrounding whitespace of a typed or pasted URI', () => {
    expect(accepted(`  ${FIXTURE_URI}\n`).address).toBe(P2WPKH);
  });

  it('ignores label, message, lightning and other unknown optional parameters', () => {
    expect(
      accepted(`bitcoin:${P2WPKH}?label=Luke%20Jr&message=Donation+for%20project&amount=1.5&lightning=lnbc1&pj=x&foo`),
    ).toEqual({ address: P2WPKH, type: 'p2wpkh', amount: '150000000' });
  });

  it.each(['req-somethingyoudontunderstand=50', 'REQ-x=1', 'req-pop=1'])('refuses a required parameter %s', (param) => {
    expect(refusal(`bitcoin:${P2WPKH}?amount=1&${param}`)).toBe(RECIPIENT_REQUEST_UNSUPPORTED);
  });

  it.each(['abc', '1,5', '-1', '1e-6', '0.000000001', '0', '0.0', '', '1.2.3', '%ZZ'])(
    'refuses the amount %p',
    (value) => {
      expect(refusal(`bitcoin:${P2WPKH}?amount=${value}`)).toBe(RECIPIENT_REQUEST_INVALID);
    },
  );

  it('accepts amounts with a trailing or leading point and refuses a second amount', () => {
    expect(accepted(`bitcoin:${P2WPKH}?amount=1.`).amount).toBe('100000000');
    expect(accepted(`bitcoin:${P2WPKH}?amount=.5`).amount).toBe('50000000');
    expect(refusal(`bitcoin:${P2WPKH}?amount=1&amount=2`)).toBe(RECIPIENT_REQUEST_INVALID);
  });

  it('refuses an address that cannot be percent-decoded', () => {
    expect(refusal('bitcoin:%E0%A4%A?amount=1')).toBe(RECIPIENT_REQUEST_INVALID);
  });

  it('refuses Lightning-only requests', () => {
    expect(refusal('lightning:lnbc10u1p3xyz')).toBe(RECIPIENT_LIGHTNING);
    expect(refusal('LIGHTNING:LNBC10U1P3XYZ')).toBe(RECIPIENT_LIGHTNING);
    expect(refusal('bitcoin:?lightning=lnbc10u1p3xyz')).toBe(RECIPIENT_LIGHTNING);
    expect(refusal('lnbc10u1p3xyzabc')).toBe(RECIPIENT_LIGHTNING);
    expect(refusal('LNURL1DP68GURN8GHJ7')).toBe(RECIPIENT_LIGHTNING);
  });

  it('refuses a URI without an address and without Lightning, and other schemes', () => {
    expect(refusal('bitcoin:')).toBe(RECIPIENT_INVALID);
    expect(refusal('bitcoin:?amount=1')).toBe(RECIPIENT_INVALID);
    expect(refusal(`ethereum:${P2WPKH}`)).toBe(RECIPIENT_INVALID);
  });

  it('refuses the address of the URI like a bare one', () => {
    expect(refusal(`bitcoin:${TESTNET_P2WPKH}?amount=1`)).toBe(RECIPIENT_WRONG_NETWORK);
    expect(refusal('bitcoin:bc1q84wf0uejehvl5yd8dgk8sjhqlk2ffu5t82247w?amount=1')).toBe(RECIPIENT_INVALID);
  });
});

describe('parseRecipient: addresses', () => {
  it.each([
    [P2PKH, 'p2pkh'],
    [P2SH, 'p2sh'],
    [P2WPKH, 'p2wpkh'],
    [P2WSH, 'p2wsh'],
    [P2TR, 'p2tr'],
  ])('accepts the mainnet address %s as %s', (address, type) => {
    expect(accepted(address)).toEqual({ address, type });
    expect(accepted(address, 'mainnet')).toEqual({ address, type });
  });

  it('refuses a bech32 address with a wrong checksum', () => {
    expect(refusal('bc1q84wf0uejehvl5yd8dgk8sjhqlk2ffu5t82247w')).toBe(RECIPIENT_INVALID);
    expect(refusal('bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3298')).toBe(RECIPIENT_INVALID);
  });

  it('refuses a Base58 address with a wrong checksum or in another case', () => {
    expect(refusal('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN3')).toBe(RECIPIENT_INVALID);
    expect(refusal(P2PKH.toLowerCase())).toBe(RECIPIENT_INVALID);
    expect(refusal(P2SH.toUpperCase())).toBe(RECIPIENT_INVALID);
  });

  it('refuses mixed case, the wrong bech32 variant and wrong program lengths', () => {
    expect(refusal('bc1Q84wf0uejehvl5yd8dgk8sjhqlk2ffu5t82247v')).toBe(RECIPIENT_INVALID);
    // A version-1 program in bech32 instead of bech32m, and a version-0 program in bech32m (BIP350).
    expect(refusal('bc1pqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqs3wf0qm')).toBe(RECIPIENT_INVALID);
    expect(refusal('bc1qqyqszqgpqyqszqgpqyqszqgpqyqszqgp340evn')).toBe(RECIPIENT_INVALID);
    // A version-0 program of 25 bytes.
    expect(refusal('bc1qqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpenffa3')).toBe(RECIPIENT_INVALID);
  });

  it('refuses witness programs this wallet cannot pay to', () => {
    // A version-2 program, and a version-1 program of 20 bytes.
    expect(refusal('bc1zqyqszqgpqyqszqgpqyqszqgpqyh6y3eq')).toBe(RECIPIENT_INVALID);
    expect(refusal('bc1pqyqszqgpqyqszqgpqyqszqgpqyqszqgp6tcjpc')).toBe(RECIPIENT_INVALID);
  });

  it('reads the output type of the standard scripts only', () => {
    const script = (...bytes: number[]) => Uint8Array.from(bytes);
    expect(scriptType(script(0x76, 0xa9, 0x14, ...new Array(20).fill(0), 0x88, 0xac))).toBe('p2pkh');
    expect(scriptType(script(0xa9, 0x14, ...new Array(20).fill(0), 0x87))).toBe('p2sh');
    expect(scriptType(script(0x00, 0x14, ...new Array(20).fill(0)))).toBe('p2wpkh');
    expect(scriptType(script(0x00, 0x20, ...new Array(32).fill(0)))).toBe('p2wsh');
    expect(scriptType(script(0x51, 0x20, ...new Array(32).fill(0)))).toBe('p2tr');
    expect(scriptType(script(0x52, 0x10, ...new Array(16).fill(0)))).toBeUndefined();
    expect(scriptType(script())).toBeUndefined();
  });

  it('refuses addresses of other coins and garbage', () => {
    expect(refusal('ltc1qqyqszqgpqyqszqgpqyqszqgpqyqszqgpq4933p')).toBe(RECIPIENT_INVALID);
    expect(refusal('LKKG9A9a8n7CeHK8Nk7RdNZiCuHZW2U789')).toBe(RECIPIENT_INVALID);
    expect(refusal('')).toBe(RECIPIENT_INVALID);
    expect(refusal('not an address')).toBe(RECIPIENT_INVALID);
    expect(refusal('0x52908400098527886E0F7030069857D2E4169EE7')).toBe(RECIPIENT_INVALID);
  });

  it.each([TESTNET_P2WPKH, TESTNET_P2TR, TESTNET_P2PKH, TESTNET_P2SH, REGTEST_P2WPKH])(
    'refuses the address %s of another network on the mainnet wallet',
    (address) => {
      expect(refusal(address)).toBe(RECIPIENT_WRONG_NETWORK);
      expect(refusal(`bitcoin:${address}`, 'mainnet')).toBe(RECIPIENT_WRONG_NETWORK);
    },
  );

  // A Waystone address (P2MR, witness version 2) of the package's test vectors: typed, pasted or scanned, as an address
  // or a payment request, it never becomes the recipient of a payment with real coins.
  it.each([WAYSTONE_P2MR, WAYSTONE_P2MR.toUpperCase(), `bitcoin:${WAYSTONE_P2MR}?amount=0.001`])(
    'refuses the Waystone address %s on the mainnet wallet',
    (value) => {
      expect(refusal(value)).toBe(RECIPIENT_INVALID);
      expect(refusal(value, 'mainnet')).toBe(RECIPIENT_INVALID);
      expect(() => recipientOf(value)).toThrow(RECIPIENT_INVALID);
    },
  );

  it("accepts the addresses of the wallet's own test network and refuses mainnet there", () => {
    expect(accepted(TESTNET_P2WPKH, 'testnet4')).toEqual({ address: TESTNET_P2WPKH, type: 'p2wpkh' });
    // Mutinynet uses the addresses of every testnet and signet (tb1, m, n, 2).
    expect(accepted(TESTNET_P2WPKH, 'mutinynet')).toEqual({ address: TESTNET_P2WPKH, type: 'p2wpkh' });
    expect(refusal(REGTEST_P2WPKH, 'mutinynet')).toBe(RECIPIENT_WRONG_NETWORK);
    expect(accepted(TESTNET_P2TR, 'testnet4')).toEqual({ address: TESTNET_P2TR, type: 'p2tr' });
    expect(accepted(REGTEST_P2WPKH, 'regtest')).toEqual({ address: REGTEST_P2WPKH, type: 'p2wpkh' });
    // Testnet and regtest share the Base58 version bytes.
    expect(accepted(TESTNET_P2PKH, 'regtest')).toEqual({ address: TESTNET_P2PKH, type: 'p2pkh' });
    expect(accepted(TESTNET_P2SH, 'testnet4')).toEqual({ address: TESTNET_P2SH, type: 'p2sh' });
    expect(refusal(REGTEST_P2WPKH, 'testnet4')).toBe(RECIPIENT_WRONG_NETWORK);
    expect(refusal(P2WPKH, 'regtest')).toBe(RECIPIENT_WRONG_NETWORK);
    expect(refusal(P2PKH, 'testnet4')).toBe(RECIPIENT_WRONG_NETWORK);
  });

  it('recipientOf gives the recipient of a taken value and throws the reason of any other', () => {
    expect(recipientOf(FIXTURE_URI)).toEqual({ address: P2WPKH, type: 'p2wpkh', amount: '100' });
    expect(recipientOf(REGTEST_P2WPKH, 'regtest')).toEqual({ address: REGTEST_P2WPKH, type: 'p2wpkh' });
    expect(() => recipientOf(REGTEST_P2WPKH)).toThrow(RECIPIENT_WRONG_NETWORK);
    expect(() => recipientOf('lightning:lnbc1')).toThrow(RECIPIENT_LIGHTNING);
  });

  it('parseAddress takes no URI', () => {
    expect(parseAddress(`bitcoin:${P2WPKH}`, 'mainnet')).toEqual({ ok: false, error: RECIPIENT_INVALID });
  });
});

describe('dust', () => {
  it('uses the standard dust limit of each output type', () => {
    expect(DUST_LIMIT).toEqual({ p2pkh: 546, p2sh: 540, p2wpkh: 294, p2wsh: 330, p2tr: 330 });
    expect(recipientDustLimit(P2PKH)).toBe(546);
    expect(recipientDustLimit(P2SH)).toBe(540);
    expect(recipientDustLimit(P2WPKH)).toBe(294);
    expect(recipientDustLimit(P2WSH)).toBe(330);
    expect(recipientDustLimit(P2TR)).toBe(330);
    expect(recipientDustLimit(REGTEST_P2WPKH, 'regtest')).toBe(294);
    expect(recipientDustLimit('not an address')).toBeUndefined();
    expect(recipientDustLimit(REGTEST_P2WPKH)).toBeUndefined();
  });

  it('finds the owner example below the limit of its address', () => {
    const recipient = accepted(FIXTURE_URI);
    expect(belowDust(recipient.amount, recipientDustLimit(recipient.address))).toBe(true);
  });

  it.each([
    ['293', 294, true],
    ['294', 294, false],
    ['545', 546, true],
    ['546', 546, false],
    ['0', 330, true],
    ['max', 294, false],
    [undefined, 294, false],
    ['100', undefined, false],
    ['1.5', 294, false],
  ] as const)('belowDust(%p, %p) is %p', (sats, limit, expected) => {
    expect(belowDust(sats, limit)).toBe(expected);
  });

  it('names the minimum in its message', () => {
    expect(AMOUNT_BELOW_DUST).toContain('{{amount}}');
  });
});
