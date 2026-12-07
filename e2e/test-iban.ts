export const TEST_IBAN_GENERATOR =
  `TEST_IBAN=$(python3 -c 'import random;b="00000"+"".join(random.choices("0123456789",k=12));` +
  `print("CH%02d%s"%(98-int(b+"121700")%97,b))')`;

function invalidTestIban(): Error {
  return new Error(
    `TEST_IBAN is required and must be a fresh invented Swiss IBAN with clearing 00000. Generate one per run with: ${TEST_IBAN_GENERATOR}`,
  );
}

export function getTestIban(): string {
  const iban = process.env.TEST_IBAN?.replace(/\s/gu, '');
  if (!iban || !/^CH\d{2}00000\d{12}$/u.test(iban)) throw invalidTestIban();

  const rearranged = `${iban.slice(4)}1217${iban.slice(2, 4)}`;
  let remainder = 0;
  for (const digit of rearranged) remainder = (remainder * 10 + Number(digit)) % 97;
  if (remainder !== 1) throw invalidTestIban();

  return iban;
}
