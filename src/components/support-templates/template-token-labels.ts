import { TemplateCatalogueGroup, TemplateTokenSelector, TemplateTokenSource } from 'src/hooks/support-templates.hook';

// Display labels for the stable token keys the API names (GET support/template/tokens). The API decides which tokens
// exist and what they resolve to; the app only names them. A key without a label shows as the key itself.
const TOKEN_LABELS: Record<string, string> = {
  'userData.id': 'User Data ID',
  'userData.mail': 'Email',
  'userData.firstname': 'Firstname',
  'userData.surname': 'Surname',
  'userData.name': 'Full name',
  'userData.verifiedName': 'Verified name',
  'userData.language': 'Language',
  'userData.country': 'Country',
  'userData.kycLevel': 'KYC level',
  'userData.phone': 'Phone',
  'transaction.id': 'Transaction ID',
  'transaction.uid': 'Transaction UID',
  'transaction.url': 'Transaction URL',
  'transaction.amountInChf': 'Amount (CHF)',
  'transaction.inputAmount': 'Input amount',
  'transaction.inputAsset': 'Input asset',
  'transaction.outputAmount': 'Output amount',
  'transaction.outputAsset': 'Output asset',
  'issue.uid': 'Issue UID',
  'issue.type': 'Issue type',
  'issue.reason': 'Issue reason',
};

const SELECTOR_LABELS: Record<TemplateTokenSelector, string> = {
  last: 'letzte',
  first: 'erste',
  issue: 'aus Issue',
};

export const SOURCE_LABELS: Record<TemplateTokenSource, string> = {
  userData: 'User Data',
  transaction: 'Transaction',
  issue: 'Issue',
};

const SELECTOR_GROUP_LABELS: Record<TemplateTokenSelector, string> = {
  last: 'Letzte Transaktion (:last)',
  first: 'Erste Transaktion (:first)',
  issue: 'Aus diesem Issue (:issue)',
};

export function tokenLabel(token: { baseKey: string; selector?: TemplateTokenSelector }): string {
  const label = TOKEN_LABELS[token.baseKey] ?? token.baseKey;
  return token.selector ? `${label} (${SELECTOR_LABELS[token.selector]})` : label;
}

// Sub-heading of a group in the picker: the transaction groups are named by how the transaction is chosen.
export function groupLabel(group: TemplateCatalogueGroup): string | undefined {
  if (group.selector) return SELECTOR_GROUP_LABELS[group.selector];
  return group.source === 'transaction' ? 'Auswahl beim Einfügen' : undefined;
}
