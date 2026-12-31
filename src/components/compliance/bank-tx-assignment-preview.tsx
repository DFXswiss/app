import type { ReactNode } from 'react';
import { useSettingsContext } from 'src/contexts/settings.context';
import type { BankTxAssignmentPreview } from 'src/hooks/bank-tx-assignment.hook';
import { formatSwissDate } from 'src/util/utils';

type Translate = (key: string, defaultValue: string, interpolation?: Record<string, string | number>) => string;

export const BUY_CRYPTO = 'BuyCrypto';

// The texts of the codes the API answers in GET bankTx/:id/assignmentPreview and GET bankTx/unassigned. The app decides
// nothing from a code but its text: a code it does not know is shown by its name, a warning stays visible and a refusal
// keeps blocking.
const EffectTexts: Record<string, string> = {
  NoChange: 'nothing changes, because it has this type already',
  TypeSet: 'the type of the bank transaction is set',
  StaysUnassigned: 'it stays in the list of unassigned bank transactions',
  InternalTransferRecorded: 'whether both accounts belong to DFX is recorded',
  TransactionCreated: 'the transaction of the customer is created',
  TransactionRequestCompleted: 'the matching open transaction request of the route is completed',
  CustodyOrderLinked: 'the purchase is linked to the existing custody order',
  CustodyOrderCreated: 'a new custody order is created for the customer',
  PaymentWebhookSent: 'the wallet services connected to the customer get a payment webhook',
  SenderBankDataStored: 'the account of the sender is stored as a bank account of the customer',
  AmlCheck: 'the AML check of the payment follows',
  CustomerMail: 'the customer gets a mail once the AML check has a result',
  ReturnCreated: 'a return is created, and the money goes back only with its refund',
  RepeatCreated: 'a repeat of the payment is created',
};

const WarningTexts: Record<string, string> = {
  SenderNameDiffers: 'The name of the sender differs from the name of the customer.',
  SenderIbanUnknown: 'The IBAN of the sender is not known for this customer.',
  RouteInactive: 'This buy route is not active.',
  RouteChainSwitchedOff: 'The blockchain of this buy route is switched off, so the purchase cannot be paid out.',
  AccountBlocked: 'The account of the customer is blocked.',
  AccountRiskBlocked: 'The risk status of the customer blocks purchases.',
  AccountMerged: 'The account of the customer was merged into another account.',
  AccountDeactivated: 'The account of the customer is deactivated.',
  UserBlocked: 'The wallet address of this buy route is blocked or deleted.',
  BoundToOtherAccount: 'This credit is bound to another customer.',
};

const RefusalTexts: Record<string, string> = {
  BuyRouteUnknown: 'There is no buy route with this ID.',
  AlreadyAssigned: 'This bank transaction is already assigned.',
  DebitCannotBeBuyCrypto: 'A debit cannot be assigned to a buy route.',
  BuyIdMissing: 'This type needs a buy ID.',
  BuyRouteWithoutAsset: 'This buy route buys no asset, so no purchase can be created on it.',
  TransactionMissing: 'This bank transaction has no transaction record to assign.',
};

const CandidateReasonTexts: Record<string, string> = {
  BankUsage: 'The remittance info contains the bank usage of this route.',
  BankUsageEndToEndId: 'The end-to-end ID of the payment contains the bank usage of this route.',
};

function codeText(translate: Translate, texts: Record<string, string>, code: string, unknown: string): string {
  return Object.prototype.hasOwnProperty.call(texts, code)
    ? translate('screens/compliance', texts[code])
    : translate('screens/compliance', unknown, { code });
}

// The reason of a suggested buy route; undefined for none and for a code without a text (the suggestion then shows
// without a stated reason).
export function candidateReasonText(translate: Translate, reason: string | undefined): string | undefined {
  return reason != null && Object.prototype.hasOwnProperty.call(CandidateReasonTexts, reason)
    ? translate('screens/compliance', CandidateReasonTexts[reason])
    : undefined;
}

type FieldCheck = (value: unknown) => boolean;

const isText: FieldCheck = (value) => typeof value === 'string';
const isNumber: FieldCheck = (value) => Number.isFinite(value);
const isId: FieldCheck = (value) => Number.isSafeInteger(value);
const isTextList: FieldCheck = (value) => Array.isArray(value) && value.every(isText);
const optional =
  (isValid: FieldCheck): FieldCheck =>
  (value) =>
    value == null || isValid(value);
const objectOf =
  (fields: Record<string, FieldCheck>): FieldCheck =>
  (value) =>
    typeof value === 'object' &&
    value !== null &&
    Object.entries(fields).every(([name, isValid]) => isValid((value as Record<string, unknown>)[name]));

const isPreview = objectOf({
  type: isText,
  bankTx: objectOf({
    id: isId,
    amount: optional(isNumber),
    currency: optional(isText),
    bookingDate: optional(isText),
    name: optional(isText),
    iban: optional(isText),
    remittanceInfo: optional(isText),
    boundUserDataId: optional(isId),
  }),
  buy: optional(
    objectOf({
      id: isId,
      active: (value) => typeof value === 'boolean',
      bankUsage: isText,
      asset: objectOf({ name: isText, blockchain: isText }),
      targetAddress: optional(isText),
      iban: optional(isText),
    }),
  ),
  customer: optional(
    objectOf({
      id: isId,
      name: optional(isText),
      accountType: optional(isText),
      kycLevel: isNumber,
      kycStatus: optional(isText),
      status: isText,
    }),
  ),
  effects: isTextList,
  warnings: isTextList,
  refusals: isTextList,
  previewToken: optional(isText),
});

// The confirmation states which amount goes where, so nothing is saved without an amount and its currency.
function namesAmount({ amount, currency }: BankTxAssignmentPreview['bankTx']): boolean {
  return isNumber(amount) && !!currency?.trim();
}

// Whether an answer of GET bankTx/:id/assignmentPreview is the preview of exactly the assignment asked for, with every
// field the page shows in its form. A buy route is always the one asked for, and only an answer that refuses may leave
// the amount, its currency, the route or its customer out. Fails closed: any other answer is no preview.
export function isPreviewOf(
  answer: unknown,
  id: number,
  type: string,
  buyId: number | undefined,
): answer is BankTxAssignmentPreview {
  if (!isPreview(answer)) return false;

  const { bankTx, buy, customer, refusals, type: answeredType } = answer as BankTxAssignmentPreview;
  if (bankTx.id !== id || answeredType !== type || (buy && buy.id !== buyId)) return false;
  return refusals.length > 0 || (namesAmount(bankTx) && (type !== BUY_CRYPTO || (buy != null && customer != null)));
}

// Whether the preview names everything the admin confirms and may be saved: no refusal, the token that binds the save,
// the amount with its currency, and for a buy route the route and its customer. Fails closed.
export function isAssignmentSaveable(preview: BankTxAssignmentPreview): boolean {
  const namesTarget = preview.type !== BUY_CRYPTO || (preview.buy != null && preview.customer != null);
  return preview.refusals.length === 0 && !!preview.previewToken && namesAmount(preview.bankTx) && namesTarget;
}

function amountText({ amount, currency }: BankTxAssignmentPreview['bankTx']): string {
  return amount == null ? '-' : [amount, currency].filter((part) => part != null).join(' ');
}

// One sentence of what saving does, built only from what the preview states.
export function assignmentSentence(translate: Translate, preview: BankTxAssignmentPreview): string {
  const { type, bankTx, buy, customer } = preview;
  const effects = preview.effects
    .map((code) => codeText(translate, EffectTexts, code, 'a further effect the server names {{code}}'))
    .join(', ');
  const values = { id: bankTx.id, amount: amountText(bankTx), effects };

  if (buy && customer) {
    const routeValues = {
      ...values,
      customer: `#${customer.id}${customer.name ? ` (${customer.name})` : ''}`,
      route: `${buy.id} (${buy.asset.name}, ${buy.asset.blockchain})`,
    };
    return effects
      ? translate(
          'screens/compliance',
          'On saving, {{amount}} of bank transaction {{id}} go to customer {{customer}} on buy route {{route}}: {{effects}}.',
          routeValues,
        )
      : translate(
          'screens/compliance',
          'On saving, {{amount}} of bank transaction {{id}} go to customer {{customer}} on buy route {{route}}.',
          routeValues,
        );
  }

  return effects
    ? translate(
        'screens/compliance',
        'On saving, bank transaction {{id}} over {{amount}} gets the type {{type}}: {{effects}}.',
        { ...values, type },
      )
    : translate('screens/compliance', 'On saving, bank transaction {{id}} over {{amount}} gets the type {{type}}.', {
        ...values,
        type,
      });
}

// A code the API sends more than once is shown once.
function uniqueCodes(codes: string[]): string[] {
  return Array.from(new Set(codes));
}

export function AssignmentWarnings({ warnings }: { warnings: string[] }): JSX.Element | null {
  const { translate } = useSettingsContext();
  if (warnings.length === 0) return null;

  return (
    <div
      role="alert"
      className="bg-dfxYellow-500/10 border border-dfxYellow-500 rounded-lg px-3 py-2 text-sm text-left text-dfxBlue-800"
      data-testid="assignment-warnings"
    >
      <p className="font-semibold">{translate('screens/compliance', 'Check this before you save')}</p>
      <ul className="list-disc pl-5">
        {uniqueCodes(warnings).map((code) => (
          <li key={code}>{codeText(translate, WarningTexts, code, 'The server warns about {{code}}.')}</li>
        ))}
      </ul>
    </div>
  );
}

function AssignmentRefusals({ refusals }: { refusals: string[] }): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <div
      role="alert"
      className="bg-dfxRed-100/10 border border-dfxRed-100 rounded-lg px-3 py-2 text-sm text-left text-dfxBlue-800"
      data-testid="assignment-refusals"
    >
      <p className="font-semibold">{translate('screens/compliance', 'This assignment cannot be saved')}</p>
      <ul className="list-disc pl-5">
        {refusals.length > 0 ? (
          uniqueCodes(refusals).map((code) => (
            <li key={code}>{codeText(translate, RefusalTexts, code, 'The server refuses it with {{code}}.')}</li>
          ))
        ) : (
          <li>
            {translate('screens/compliance', 'The answer of the check is incomplete. Check the assignment again.')}
          </li>
        )}
      </ul>
    </div>
  );
}

function Section({ title, rows }: { title: string; rows: [label: string, value: ReactNode][] }): JSX.Element {
  return (
    <section aria-label={title} className="bg-white border border-dfxGray-400 rounded-lg p-3 text-sm text-dfxBlue-800">
      <h3 className="font-semibold mb-2">{title}</h3>
      <dl className="flex flex-col gap-1">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-dfxGray-800">{label}</dt>
            <dd className="[overflow-wrap:anywhere]">{value || '-'}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

interface BankTxAssignmentPreviewPanelProps {
  preview: BankTxAssignmentPreview;
  onOpenCustomer: (userDataId: number) => void;
}

// The answer of the check, side by side: the bank transaction, the customer the money goes to and the buy route, below
// what to look at and what blocks saving.
export function BankTxAssignmentPreviewPanel({
  preview,
  onOpenCustomer,
}: BankTxAssignmentPreviewPanelProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { bankTx, buy, customer, warnings, refusals } = preview;
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/compliance', key, values);

  const customerLink = (id: number) => (
    <button
      type="button"
      className="text-dfxBlue-800 underline hover:text-dfxBlue-400"
      onClick={() => onOpenCustomer(id)}
    >
      {t('Customer')} #{id}
    </button>
  );

  return (
    <div className="flex flex-col gap-3 text-left" data-testid="assignment-preview">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Section
          title={t('Bank transaction {{id}}', { id: bankTx.id })}
          rows={[
            [t('Amount'), amountText(bankTx)],
            [t('Booking date'), bankTx.bookingDate && formatSwissDate(bankTx.bookingDate)],
            [t('Sender'), bankTx.name],
            [t('Sender IBAN'), bankTx.iban],
            [t('Remittance info'), bankTx.remittanceInfo],
            ...(bankTx.boundUserDataId != null
              ? [[t('Bound to'), customerLink(bankTx.boundUserDataId)] as [string, ReactNode]]
              : []),
          ]}
        />
        {customer && (
          <Section
            title={t('Customer')}
            rows={[
              [t('Account ID'), customerLink(customer.id)],
              [t('Name'), customer.name],
              [t('Account type'), customer.accountType],
              [t('KYC Level'), String(customer.kycLevel)],
              [t('KYC status'), customer.kycStatus],
              [t('Account status'), customer.status],
            ]}
          />
        )}
        {buy && (
          <Section
            title={t('Buy route')}
            rows={[
              [t('Buy ID'), String(buy.id)],
              [t('Asset'), `${buy.asset.name} (${buy.asset.blockchain})`],
              ...(buy.targetAddress ? [[t('Target address'), buy.targetAddress] as [string, ReactNode]] : []),
              ...(buy.iban ? [[t('Target IBAN'), buy.iban] as [string, ReactNode]] : []),
              [t('Bank usage'), buy.bankUsage],
              [t('Active'), translate('general/actions', buy.active ? 'Yes' : 'No')],
            ]}
          />
        )}
      </div>
      <AssignmentWarnings warnings={warnings} />
      {!isAssignmentSaveable(preview) && <AssignmentRefusals refusals={refusals} />}
    </div>
  );
}
