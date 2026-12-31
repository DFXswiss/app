// The preview of a bank transaction's assignment (GET bankTx/:id/assignmentPreview): the credit, the customer and the buy
// route side by side, the texts of the API's codes, an unknown code by its name, the sentence of the confirmation and
// when a preview may be saved at all.

const mockTranslate = (_ns: string, key: string, values?: Record<string, string | number>) =>
  key.replace(/\{\{(\w+)\}\}/g, (_match: string, name: string) => String(values?.[name]));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: mockTranslate }),
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import {
  assignmentSentence,
  AssignmentWarnings,
  BankTxAssignmentPreviewPanel,
  candidateReasonText,
  isAssignmentSaveable,
  isPreviewOf,
} from 'src/components/compliance/bank-tx-assignment-preview';
import type { BankTxAssignmentPreview } from 'src/hooks/bank-tx-assignment.hook';
import de from 'src/translations/languages/de.json';
import fr from 'src/translations/languages/fr.json';
import itLang from 'src/translations/languages/it.json';
import { formatSwissDate } from 'src/util/utils';

const BOOKING_DATE = '2026-06-12T12:00:00.000Z';

function preview(overrides: Partial<BankTxAssignmentPreview> = {}): BankTxAssignmentPreview {
  return {
    type: 'BuyCrypto',
    bankTx: {
      id: 42,
      amount: 100.5,
      currency: 'EUR',
      bookingDate: BOOKING_DATE,
      name: 'Alice Example',
      iban: 'CH9300762011623852957',
      remittanceInfo: 'AAAA-1111-BBBB',
      type: 'Pending',
    },
    buy: {
      id: 7,
      active: true,
      bankUsage: 'AAAA-1111-BBBB',
      asset: { name: 'USDC', blockchain: 'Ethereum' },
      targetAddress: '0x0000000000000000000000000000000000000001',
    },
    customer: {
      id: 8801,
      name: 'Alice Example',
      accountType: 'Personal',
      kycLevel: 50,
      kycStatus: 'Completed',
      status: 'Active',
    },
    effects: ['TransactionCreated'],
    warnings: [],
    refusals: [],
    previewToken: 'token-1',
    ...overrides,
  };
}

// label and value of each row of one section, as shown
function rowsOf(section: string): Record<string, string | null> {
  const rows = screen.getByRole('region', { name: section }).querySelectorAll('dl > div');
  return Object.fromEntries(
    Array.from(rows).map((row) => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent]),
  );
}

describe('BankTxAssignmentPreviewPanel', () => {
  it('shows the credit, the customer and the buy route side by side', () => {
    render(<BankTxAssignmentPreviewPanel preview={preview()} onOpenCustomer={jest.fn()} />);

    expect(rowsOf('Bank transaction 42')).toEqual({
      Amount: '100.5 EUR',
      'Booking date': formatSwissDate(BOOKING_DATE),
      Sender: 'Alice Example',
      'Sender IBAN': 'CH9300762011623852957',
      'Remittance info': 'AAAA-1111-BBBB',
    });
    expect(rowsOf('Customer')).toEqual({
      'Account ID': 'Customer #8801',
      Name: 'Alice Example',
      'Account type': 'Personal',
      'KYC Level': '50',
      'KYC status': 'Completed',
      'Account status': 'Active',
    });
    expect(rowsOf('Buy route')).toEqual({
      'Buy ID': '7',
      Asset: 'USDC (Ethereum)',
      'Target address': '0x0000000000000000000000000000000000000001',
      'Bank usage': 'AAAA-1111-BBBB',
      Active: 'Yes',
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a dash for what the API leaves out, the KYC level 0, the target IBAN and an inactive route', () => {
    render(
      <BankTxAssignmentPreviewPanel
        preview={preview({
          bankTx: { id: 42, type: 'Pending' },
          customer: { id: 8801, kycLevel: 0, status: 'Active' },
          buy: {
            id: 7,
            active: false,
            bankUsage: 'AAAA-1111-BBBB',
            asset: { name: 'EUR', blockchain: 'Fiat' },
            iban: 'CH5604835012345678009',
          },
        })}
        onOpenCustomer={jest.fn()}
      />,
    );

    expect(rowsOf('Bank transaction 42')).toEqual({
      Amount: '-',
      'Booking date': '-',
      Sender: '-',
      'Sender IBAN': '-',
      'Remittance info': '-',
    });
    expect(rowsOf('Customer')).toEqual(
      expect.objectContaining({ Name: '-', 'Account type': '-', 'KYC Level': '0', 'KYC status': '-' }),
    );
    expect(rowsOf('Buy route')).toEqual({
      'Buy ID': '7',
      Asset: 'EUR (Fiat)',
      'Target IBAN': 'CH5604835012345678009',
      'Bank usage': 'AAAA-1111-BBBB',
      Active: 'No',
    });
  });

  it('opens the customer of the route and the one the credit is bound to', () => {
    const onOpenCustomer = jest.fn();
    render(
      <BankTxAssignmentPreviewPanel
        preview={preview({ bankTx: { id: 42, type: 'Pending', boundUserDataId: 9902 } })}
        onOpenCustomer={onOpenCustomer}
      />,
    );

    expect(rowsOf('Bank transaction 42')['Bound to']).toBe('Customer #9902');
    fireEvent.click(screen.getByRole('button', { name: 'Customer #9902' }));
    fireEvent.click(screen.getByRole('button', { name: 'Customer #8801' }));
    expect(onOpenCustomer.mock.calls).toEqual([[9902], [8801]]);
  });

  it('shows only the bank transaction for a type without a route', () => {
    render(
      <BankTxAssignmentPreviewPanel
        preview={preview({ type: 'Internal', buy: undefined, customer: undefined })}
        onOpenCustomer={jest.fn()}
      />,
    );

    expect(screen.getAllByRole('region')).toHaveLength(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    ['BuyRouteUnknown', 'There is no buy route with this ID.'],
    ['AlreadyAssigned', 'This bank transaction is already assigned.'],
    ['DebitCannotBeBuyCrypto', 'A debit cannot be assigned to a buy route.'],
    ['BuyIdMissing', 'This type needs a buy ID.'],
    ['BuyRouteWithoutAsset', 'This buy route buys no asset, so no purchase can be created on it.'],
    ['TransactionMissing', 'This bank transaction has no transaction record to assign.'],
    ['SomethingNew', 'The server refuses it with SomethingNew.'],
    // an inherited property name is a code like any other
    ['toString', 'The server refuses it with toString.'],
  ])('says why the refusal %s blocks saving', (code, text) => {
    render(<BankTxAssignmentPreviewPanel preview={preview({ refusals: [code] })} onOpenCustomer={jest.fn()} />);

    const refusals = screen.getByRole('alert');
    expect(refusals).toHaveTextContent('This assignment cannot be saved');
    expect(within(refusals).getByRole('listitem')).toHaveTextContent(text);
  });

  it('shows a refusal the API sends twice once', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const refusals = ['AlreadyAssigned', 'BuyIdMissing', 'AlreadyAssigned'];
    render(<BankTxAssignmentPreviewPanel preview={preview({ refusals })} onOpenCustomer={jest.fn()} />);

    const items = within(screen.getByRole('alert')).getAllByRole('listitem');
    const errors = consoleError.mock.calls;
    consoleError.mockRestore();
    expect(items.map((item) => item.textContent)).toEqual([
      'This bank transaction is already assigned.',
      'This type needs a buy ID.',
    ]);
    expect(errors).toEqual([]);
  });

  it('says that a preview without a token cannot be saved', () => {
    render(<BankTxAssignmentPreviewPanel preview={preview({ previewToken: undefined })} onOpenCustomer={jest.fn()} />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'The answer of the check is incomplete. Check the assignment again.',
    );
  });
});

describe('AssignmentWarnings', () => {
  it.each([
    ['SenderNameDiffers', 'The name of the sender differs from the name of the customer.'],
    ['SenderIbanUnknown', 'The IBAN of the sender is not known for this customer.'],
    ['RouteInactive', 'This buy route is not active.'],
    ['RouteChainSwitchedOff', 'The blockchain of this buy route is switched off, so the purchase cannot be paid out.'],
    ['AccountBlocked', 'The account of the customer is blocked.'],
    ['AccountRiskBlocked', 'The risk status of the customer blocks purchases.'],
    ['AccountMerged', 'The account of the customer was merged into another account.'],
    ['AccountDeactivated', 'The account of the customer is deactivated.'],
    ['UserBlocked', 'The wallet address of this buy route is blocked or deleted.'],
    ['BoundToOtherAccount', 'This credit is bound to another customer.'],
    ['SomethingNew', 'The server warns about SomethingNew.'],
  ])('shows the warning %s', (code, text) => {
    render(<AssignmentWarnings warnings={[code]} />);

    const warnings = screen.getByRole('alert');
    expect(warnings).toHaveTextContent('Check this before you save');
    expect(within(warnings).getByRole('listitem')).toHaveTextContent(text);
  });

  it('shows a warning the API sends twice once', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<AssignmentWarnings warnings={['SomethingNew', 'RouteInactive', 'SomethingNew']} />);

    const items = within(screen.getByRole('alert')).getAllByRole('listitem');
    const errors = consoleError.mock.calls;
    consoleError.mockRestore();
    expect(items.map((item) => item.textContent)).toEqual([
      'The server warns about SomethingNew.',
      'This buy route is not active.',
    ]);
    expect(errors).toEqual([]);
  });

  it('shows nothing without a warning', () => {
    const { container } = render(<AssignmentWarnings warnings={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe('assignmentSentence', () => {
  it('names the amount, the customer, the route and every effect', () => {
    const effects = ['TransactionCreated', 'SenderBankDataStored', 'AmlCheck', 'CustomerMail', 'SomethingNew'];

    expect(assignmentSentence(mockTranslate, preview({ effects }))).toBe(
      'On saving, 100.5 EUR of bank transaction 42 go to customer #8801 (Alice Example) on buy route 7 (USDC, Ethereum): the transaction of the customer is created, the account of the sender is stored as a bank account of the customer, the AML check of the payment follows, the customer gets a mail once the AML check has a result, a further effect the server names SomethingNew.',
    );
  });

  it.each([
    [
      'TransactionRequestCompleted',
      'the matching open transaction request of the route is completed',
      'die passende offene Transaktionsanfrage der Route wird abgeschlossen',
      'la demande de transaction ouverte correspondante de la route est clôturée',
      'la richiesta di transazione aperta corrispondente del percorso viene completata',
    ],
    [
      'CustodyOrderLinked',
      'the purchase is linked to the existing custody order',
      'der Kauf wird mit der bestehenden Custody-Order verknüpft',
      'l’achat est lié à l’ordre de conservation existant',
      'l’acquisto viene collegato all’ordine di custodia esistente',
    ],
    [
      'CustodyOrderCreated',
      'a new custody order is created for the customer',
      'für den Kunden wird eine neue Custody-Order erstellt',
      'un nouvel ordre de conservation est créé pour le client',
      'viene creato un nuovo ordine di custodia per il cliente',
    ],
    [
      'PaymentWebhookSent',
      'the wallet services connected to the customer get a payment webhook',
      'die mit dem Kunden verbundenen Wallet-Dienste erhalten einen Webhook zur Zahlung',
      'les services de portefeuille liés au client reçoivent un webhook concernant le paiement',
      'i servizi wallet collegati al cliente ricevono un webhook relativo al pagamento',
    ],
  ])('names the effect %s of a purchase in every language', (code, english, german, french, italian) => {
    const sentenceStart = 'On saving, 100.5 EUR of bank transaction 42 go to customer #8801 (Alice Example)';

    expect(assignmentSentence(mockTranslate, preview({ effects: [code] }))).toBe(
      `${sentenceStart} on buy route 7 (USDC, Ethereum): ${english}.`,
    );
    const catalogs: Record<string, Record<string, string>>[] = [de, fr, itLang];
    expect(catalogs.map((catalog) => catalog['screens/compliance'][english])).toEqual([german, french, italian]);
  });

  it.each([
    ['NoChange', 'nothing changes, because it has this type already'],
    ['StaysUnassigned', 'it stays in the list of unassigned bank transactions'],
    ['InternalTransferRecorded', 'whether both accounts belong to DFX is recorded'],
  ])('names the effect %s of a type without a route', (code, text) => {
    const type = { type: 'Internal', buy: undefined, customer: undefined };

    expect(assignmentSentence(mockTranslate, preview({ ...type, effects: [code] }))).toBe(
      `On saving, bank transaction 42 over 100.5 EUR gets the type Internal: ${text}.`,
    );
  });

  it('states no effect the API does not name, and a customer without a name by the account ID', () => {
    const customer = { id: 8801, kycLevel: 50, status: 'Active' };

    expect(assignmentSentence(mockTranslate, preview({ effects: [], customer }))).toBe(
      'On saving, 100.5 EUR of bank transaction 42 go to customer #8801 on buy route 7 (USDC, Ethereum).',
    );
  });

  it('names the type and its effects for a type without a route', () => {
    const type = { type: 'BankTxReturn', buy: undefined, customer: undefined };

    expect(
      assignmentSentence(mockTranslate, preview({ ...type, effects: ['TypeSet', 'ReturnCreated', 'RepeatCreated'] })),
    ).toBe(
      'On saving, bank transaction 42 over 100.5 EUR gets the type BankTxReturn: the type of the bank transaction is set, a return is created, and the money goes back only with its refund, a repeat of the payment is created.',
    );
    expect(assignmentSentence(mockTranslate, preview({ ...type, effects: [] }))).toBe(
      'On saving, bank transaction 42 over 100.5 EUR gets the type BankTxReturn.',
    );
  });
});

describe('isAssignmentSaveable', () => {
  const noTarget = { buy: undefined, customer: undefined };

  it.each<[string, Partial<BankTxAssignmentPreview>, boolean]>([
    ['a complete buy route', {}, true],
    ['a type without a route', { type: 'Internal', ...noTarget }, true],
    ['a warning', { warnings: ['AccountBlocked'] }, true],
    ['a refusal', { refusals: ['AlreadyAssigned'] }, false],
    ['no token', { previewToken: undefined }, false],
    ['an empty token', { previewToken: '' }, false],
    ['no route', { buy: undefined }, false],
    ['no customer', { customer: undefined }, false],
    ['no amount', { bankTx: { id: 42, currency: 'EUR' } }, false],
    ['no currency', { bankTx: { id: 42, amount: 100.5 } }, false],
    ['an empty currency', { bankTx: { id: 42, amount: 100.5, currency: '' } }, false],
  ])('answers for %s', (_, overrides, saveable) => {
    expect(isAssignmentSaveable(preview(overrides))).toBe(saveable);
  });
});

describe('isPreviewOf', () => {
  const { bankTx, buy, customer } = preview();
  const noTarget = { buy: undefined, customer: undefined };

  it.each<[string, unknown]>([
    ['the preview of the assignment', preview()],
    [
      'only the required fields',
      preview({
        bankTx: { id: 42, amount: 100.5, currency: 'EUR' },
        customer: { id: 8801, kycLevel: 0, status: 'Active' },
      }),
    ],
    ['the amount 0', preview({ bankTx: { ...bankTx, amount: 0 } })],
    ['a refusal without an amount and a currency', preview({ bankTx: { id: 42 }, refusals: ['AlreadyAssigned'] })],
    ['null for a field left out', { ...preview(), bankTx: { ...bankTx, name: null }, previewToken: null }],
    ['no token', preview({ previewToken: undefined })],
    ['an unknown code', preview({ effects: ['SomethingNew'], warnings: ['SomethingNew'], refusals: ['SomethingNew'] })],
    ['a refusal without a route and a customer', preview({ ...noTarget, refusals: ['BuyRouteUnknown'] })],
  ])('accepts %s', (_, answer) => {
    expect(isPreviewOf(answer, 42, 'BuyCrypto', 7)).toBe(true);
  });

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['null', null],
    ['a text', 'preview'],
    ['an empty object', {}],
    ['no bank transaction', { ...preview(), bankTx: undefined }],
    ['another bank transaction', preview({ bankTx: { ...bankTx, id: 43 } })],
    ['another type', preview({ type: 'BuyFiat' })],
    ['another buy route', { ...preview(), buy: { ...buy, id: 8 } }],
    ['another buy route of a refusal', { ...preview(), buy: { ...buy, id: 8 }, refusals: ['AlreadyAssigned'] }],
    ['no route', preview({ buy: undefined })],
    ['no customer', preview({ customer: undefined })],
    ['a route without a state', { ...preview(), buy: { ...buy, active: undefined } }],
    ['a route without a bank usage', { ...preview(), buy: { ...buy, bankUsage: undefined } }],
    ['a route without an asset', { ...preview(), buy: { ...buy, asset: undefined } }],
    ['an asset without a blockchain', { ...preview(), buy: { ...buy, asset: { name: 'USDC' } } }],
    ['a customer without an ID', { ...preview(), customer: { ...customer, id: undefined } }],
    ['a customer without a KYC level', { ...preview(), customer: { ...customer, kycLevel: undefined } }],
    ['a customer without a status', { ...preview(), customer: { ...customer, status: undefined } }],
    ['a name that is no text', { ...preview(), customer: { ...customer, name: { first: 'Alice' } } }],
    ['an amount that is no number', { ...preview(), bankTx: { ...bankTx, amount: '100.5' } }],
    ['an amount that is not finite', preview({ bankTx: { ...bankTx, amount: Number.NaN } })],
    ['no amount', preview({ bankTx: { ...bankTx, amount: undefined } })],
    ['null as the amount', { ...preview(), bankTx: { ...bankTx, amount: null } }],
    ['no currency', preview({ bankTx: { ...bankTx, currency: undefined } })],
    ['null as the currency', { ...preview(), bankTx: { ...bankTx, currency: null } }],
    ['an empty currency', preview({ bankTx: { ...bankTx, currency: '' } })],
    ['a blank currency', preview({ bankTx: { ...bankTx, currency: ' ' } })],
    ['no effects', { ...preview(), effects: undefined }],
    ['warnings that are no list', { ...preview(), warnings: 'AccountBlocked' }],
    ['refusals that are no codes', { ...preview(), refusals: [null] }],
    ['a token that is no text', { ...preview(), previewToken: 1 }],
  ])('rejects %s', (_, answer) => {
    expect(isPreviewOf(answer, 42, 'BuyCrypto', 7)).toBe(false);
  });

  it('accepts a type without a route only without one', () => {
    expect(isPreviewOf(preview({ type: 'Internal', ...noTarget }), 42, 'Internal', undefined)).toBe(true);
    expect(isPreviewOf(preview({ type: 'Internal' }), 42, 'Internal', undefined)).toBe(false);
  });

  it('rejects a type without a route that names no amount', () => {
    const answer = preview({ type: 'Internal', ...noTarget, bankTx: { ...bankTx, amount: undefined } });

    expect(isPreviewOf(answer, 42, 'Internal', undefined)).toBe(false);
  });
});

describe('candidateReasonText', () => {
  it('has a text for the known reasons and none for an unknown or a missing one', () => {
    expect(candidateReasonText(mockTranslate, 'BankUsage')).toBe(
      'The remittance info contains the bank usage of this route.',
    );
    expect(candidateReasonText(mockTranslate, 'BankUsageEndToEndId')).toBe(
      'The end-to-end ID of the payment contains the bank usage of this route.',
    );
    expect(candidateReasonText(mockTranslate, 'SomethingNew')).toBeUndefined();
    expect(candidateReasonText(mockTranslate, undefined)).toBeUndefined();
  });
});
