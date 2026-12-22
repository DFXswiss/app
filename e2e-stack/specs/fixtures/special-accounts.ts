import { randomInt } from 'node:crypto';
import { apiPost } from './api-client';
import { loginAs } from './auth';
import { queryOne } from './db';
import { syntheticSwissIban, trackRow } from './factories';

/**
 * A row of the API's special-account list, written through the admin endpoint, which also clears the API's cache of
 * the list. Removed again at teardown.
 */
export async function addSpecialExternalAccount(type: 'MultiAccountIban' | 'BannedBic', value: string): Promise<void> {
  const { jwt } = await loginAs('Admin');
  const entry = await apiPost<{ id: number }>(
    'specialExternalAccount',
    { type, name: `E2E ${type}`, value, comment: 'e2e-stack' },
    { jwt },
  );
  trackRow('special_external_account', entry.id);
}

/**
 * A fresh IBAN of a blocked bank: the bank details of the IBAN (a `bank_account` row written by SQL, because the stack
 * resolves no BIC for a synthetic IBAN) carry a BIC of their own, and that BIC is listed as BannedBic. The API refuses
 * a refund to it with the code BIC_NOT_ALLOWED (TransactionUtilService.validateChargebackIban).
 */
export async function blockedBankIban(): Promise<string> {
  const iban = syntheticSwissIban();
  const bic = `${Array.from({ length: 4 }, () => String.fromCharCode(65 + randomInt(26))).join('')}CHZZXXX`;
  const bankAccount = await queryOne<{ id: number }>(
    `INSERT INTO bank_account (iban, bic, result) VALUES ($1, $2, 'passed') RETURNING id`,
    [iban, bic],
  );
  if (!bankAccount) throw new Error('blockedBankIban: the bank_account row was not written');
  trackRow('bank_account', bankAccount.id);
  await addSpecialExternalAccount('BannedBic', `^${bic}$`);
  return iban;
}
