// Partner customer overview: the commission summary, the customer rows with the fee states the API reports, the
// search over the loaded customers, the loading state and its retry, paging, the details of a customer, the actions
// handed to the screen, every failure the component turns into a message, a reload that fails without leaving the
// earlier list or sums on screen, and answers that arrive after a reload or after the component is gone.

const mockGetCustomers = jest.fn();
const mockGetCustomer = jest.fn();
const mockGetCommission = jest.fn();

// The ESM package @dfx.swiss/react is not transformed by jest: keep the real hook module (enums, types) from
// loading it through guarded-api.hook, and give the utils the component imports what they need at runtime.
jest.mock('@dfx.swiss/react', () => ({ UserRole: {}, Utils: {} }));

jest.mock('src/hooks/guarded-api.hook', () => ({
  useGuardedApi: () => ({ call: jest.fn() }),
}));

jest.mock('src/hooks/partner-customer.hook', () => ({
  ...jest.requireActual('src/hooks/partner-customer.hook'),
  usePartnerCustomers: () => ({
    getCustomers: mockGetCustomers,
    getCustomer: mockGetCustomer,
    getCommission: mockGetCommission,
  }),
}));

const mockCopy = jest.fn();

jest.mock('src/hooks/clipboard.hook', () => ({
  useClipboard: () => ({ copy: mockCopy, isCopying: false }),
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

const API_OFF_KEY = 'The onboarding fee API is switched off.';
const API_OFF_TRANSLATED = 'Die Onboarding-Gebühren-API ist ausgeschaltet.';

const mockSettings = {
  translate: (_namespace: string, key: string, params?: Record<string, string>) => {
    const text = key === API_OFF_KEY ? API_OFF_TRANSLATED : key;
    return params ? text.replace(/\{\{(\w+)\}\}/g, (_match, name) => params[name] ?? '') : text;
  },
};

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => mockSettings,
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  ADDRESS_COPIED_MS,
  PARTNER_CUSTOMER_PAGE_SIZE,
  PARTNER_HISTORY_PAGE_SIZE,
  PartnerCustomerOverview,
  shortAddress,
} from 'src/components/partner/partner-customer-overview';
import {
  PartnerCommissionState,
  PartnerCommissionSummary,
  PartnerCustomer,
  PartnerCustomerDetail,
  PartnerOnboardingFeeState,
  PartnerTransactionState,
} from 'src/hooks/partner-customer.hook';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (e: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const DATE = '2026-12-01T10:00:00.000Z';

const charged: PartnerCustomer = {
  address: '0xcharged',
  registered: DATE,
  onboardingFee: {
    state: PartnerOnboardingFeeState.CHARGED,
    amount: 400,
    chargeCount: 1,
    charges: [{ transactionId: 210, date: DATE, amount: 400 }],
  },
  transactionCount: 2,
  commissionEur: 4.75,
  bonusChf: 103.12,
};

const assigned: PartnerCustomer = {
  address: '0xassigned',
  registered: DATE,
  onboardingFee: { state: PartnerOnboardingFeeState.ASSIGNED, amount: 800, chargeCount: 0, charges: [] },
  transactionCount: 0,
  commissionEur: 0,
  bonusChf: 0,
};

const none: PartnerCustomer = {
  address: '0xnone',
  registered: DATE,
  onboardingFee: { state: PartnerOnboardingFeeState.NOT_ASSIGNED, chargeCount: 0, charges: [] },
  transactionCount: 0,
  commissionEur: 0,
  bonusChf: 0,
};

const summary: PartnerCommissionSummary = {
  totalChf: 123.12,
  completeChf: 103.12,
  openChf: 20,
  failedChf: 0,
  openCreditEur: 21,
  commissions: [
    {
      id: 2,
      date: DATE,
      amountChf: 20,
      state: PartnerCommissionState.CREATED,
    },
    {
      id: 1,
      date: DATE,
      customerAddress: '0xcharged',
      transactionId: 210,
      amount: 0.00118,
      asset: 'BTC',
      amountChf: 103.12,
      amountEur: 110,
      state: PartnerCommissionState.COMPLETE,
      outputDate: DATE,
    },
  ],
};

const detail: PartnerCustomerDetail = {
  address: '0xcharged',
  transactions: [
    {
      id: 220,
      date: DATE,
      inputAmount: 50,
      inputAsset: 'EUR',
      state: PartnerTransactionState.PENDING,
      onboardingFeeCharged: false,
    },
    {
      id: 210,
      date: DATE,
      inputAmount: 1000,
      inputAsset: 'CHF',
      state: PartnerTransactionState.PAID_OUT,
      feeAmount: 412.5,
      feeAsset: 'CHF',
      feeAmountChf: 412.5,
      onboardingFeeCharged: true,
      commissionEur: 4.75,
      outputDate: DATE,
    },
  ],
  commissions: [summary.commissions[1]],
};

function renderOverview(props: Partial<Parameters<typeof PartnerCustomerOverview>[0]> = {}) {
  const onAssign = jest.fn();
  const onRemove = jest.fn();
  const utils = render(
    <PartnerCustomerOverview reloadKey={0} isSaving={false} onAssign={onAssign} onRemove={onRemove} {...props} />,
  );
  return { ...utils, onAssign, onRemove };
}

// The row of a customer by its full wallet address: shown whole, or shortened with the full address as its tooltip.
function customerItem(address: string): HTMLElement {
  const item = screen.getAllByTestId('partner-customer').find((row) => {
    const shown = row.querySelector('p.font-mono');
    return shown?.textContent === address || shown?.getAttribute('title') === address;
  });
  if (!item) throw new Error(`no row for ${address}`);
  return item;
}

// The value of a cell of a customer row: the element after the cell's label (shown on a phone, read by a screen reader
// on a desktop).
function cellValue(item: HTMLElement, label: string): HTMLElement {
  return within(item).getByText(label, { selector: 'span' }).nextElementSibling as HTMLElement;
}

const emptyDetail: PartnerCustomerDetail = { address: '0xcharged', transactions: [], commissions: [] };

// Opens the details of a customer row and waits for the answer of its request.
async function openDetails(item: HTMLElement): Promise<HTMLElement> {
  const toggle = within(item).getByRole('button', { name: 'Show details' });
  fireEvent.click(toggle);
  const panel = document.getElementById(toggle.getAttribute('aria-controls') as string) as HTMLElement;
  await waitFor(() => expect(mockGetCustomer).toHaveBeenCalled());
  await act(async () => undefined);
  return panel;
}

// The charges listed in the open details of a customer row, in the order shown.
function charges(item: HTMLElement): (string | null)[] {
  const list = within(item).queryByRole('list', { name: 'Charged' });
  return list
    ? within(list)
        .getAllByRole('listitem')
        .map((charge) => charge.textContent)
    : [];
}

describe('PartnerCustomerOverview', () => {
  beforeEach(() => {
    mockGetCustomers.mockReset();
    mockGetCustomer.mockReset();
    mockGetCommission.mockReset();
    mockGetCommission.mockResolvedValue(summary);
    mockCopy.mockReset();
  });

  it('shows the commission summary and the customers with the fee state the API reports', async () => {
    mockGetCustomers.mockResolvedValue({ total: 3, customers: [charged, assigned, none] });

    renderOverview();

    expect(await screen.findByText('0xcharged', { selector: 'p' })).toBeInTheDocument();
    expect(mockGetCustomers).toHaveBeenCalledWith(0, PARTNER_CUSTOMER_PAGE_SIZE);

    const chargedItem = customerItem('0xcharged');
    // The row shows the state and the amount; the charge with its transaction is in the details.
    expect(cellValue(chargedItem, 'Onboarding fee')).toHaveTextContent(/^ChargedCHF 400$/);
    expect(charges(chargedItem)).toEqual([]);
    expect(cellValue(chargedItem, 'Buys')).toHaveTextContent(/^2$/);
    expect(cellValue(chargedItem, 'Commission')).toHaveTextContent(/^EUR 4\.75$/);
    expect(cellValue(chargedItem, 'Bonus')).toHaveTextContent(/^CHF 103\.12$/);
    expect(within(chargedItem).getByText('Registered on 01.12.2026')).toBeInTheDocument();
    expect(cellValue(customerItem('0xassigned'), 'Onboarding fee')).toHaveTextContent(
      /^Assigned, not yet chargedCHF 800$/,
    );
    expect(cellValue(customerItem('0xnone'), 'Onboarding fee')).toHaveTextContent(/^Not assigned$/);
    // Every customer offers the assignment; the removal only where there is a fee to remove.
    expect(within(customerItem('0xnone')).getByRole('button', { name: 'Assign fee' })).toBeEnabled();
    expect(within(customerItem('0xnone')).queryByRole('button', { name: 'Remove fee' })).toBeNull();
    expect(within(chargedItem).getByRole('button', { name: 'Remove fee' })).toBeEnabled();
    expect(within(customerItem('0xassigned')).getByRole('button', { name: 'Remove fee' })).toBeEnabled();
    expect(screen.queryByText(/was charged/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    // The column headings of the desktop table, apart from the rows and hidden from a screen reader, which reads the
    // label of each cell instead.
    expect(screen.getByText('Customer').parentElement).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('list', { name: 'Your customers' }).children).toHaveLength(3);

    expect(await screen.findByText('CHF 123.12', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText('CHF 103.12', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText('CHF 20.00', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText('CHF 0.00', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText('EUR 21.00')).toBeInTheDocument();
    expect(screen.getByText('Referral credit payout')).toBeInTheDocument();
    expect(screen.getByText('0xcharged', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('0.00118 BTC')).toBeInTheDocument();
    expect(screen.getByText('Created')).toBeInTheDocument();
    expect(screen.getByText('Complete')).toBeInTheDocument();
  });

  it('warns when the API reports more than one charge, and reports a charge without its transaction', async () => {
    mockGetCustomers.mockResolvedValue({
      total: 2,
      customers: [
        { ...charged, onboardingFee: { ...charged.onboardingFee, chargeCount: 2 } },
        {
          ...none,
          address: '0xlegacy',
          onboardingFee: { state: PartnerOnboardingFeeState.CHARGED, chargeCount: 1, charges: [] },
        },
      ],
    });

    renderOverview();

    // The row warns in a few words, always visible; the details say it in a sentence and list the charges.
    const item = await waitFor(() => customerItem('0xcharged'));
    expect(within(item).getByTestId('partner-customer-repeated-charge')).toHaveTextContent(/^Charged 2 times$/);
    expect(cellValue(item, 'Onboarding fee')).toHaveTextContent(/^ChargedCHF 400Charged 2 times$/);
    expect(screen.queryByText('The onboarding fee was charged 2 times.')).toBeNull();
    mockGetCustomer.mockResolvedValue(emptyDetail);
    await openDetails(item);
    expect(within(item).getByText('The onboarding fee was charged 2 times.')).toBeInTheDocument();
    expect(charges(item)).toEqual(['CHF 400 on transaction 210 (01.12.2026)']);

    // A charge known by its count only shows the state alone, in the row and in the details.
    const legacy = customerItem('0xlegacy');
    expect(cellValue(legacy, 'Onboarding fee')).toHaveTextContent(/^Charged$/);
    expect(within(legacy).queryByTestId('partner-customer-repeated-charge')).toBeNull();
    mockGetCustomer.mockResolvedValue({ ...emptyDetail, address: '0xlegacy' });
    const panel = await openDetails(legacy);
    expect(charges(legacy)).toEqual([]);
    expect(within(panel).getByText('Charged')).toBeInTheDocument();
  });

  it('shows a commission sum the API leaves out as unknown and the other sums normally', async () => {
    mockGetCustomers.mockResolvedValue({ total: 0, customers: [] });
    mockGetCommission.mockResolvedValue({ ...summary, totalChf: undefined, openChf: undefined });

    renderOverview();

    expect(await screen.findByText('CHF 103.12', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText('Total').nextElementSibling).toHaveTextContent(/^-$/);
    expect(screen.getByText('Paid out', { selector: 'dt' }).nextElementSibling).toHaveTextContent(/^CHF 103\.12$/);
    expect(screen.getByText('Open').nextElementSibling).toHaveTextContent(/^-$/);
    expect(screen.getByText('Failed', { selector: 'dt' }).nextElementSibling).toHaveTextContent(/^CHF 0\.00$/);
    expect(screen.getAllByText('-', { selector: 'dd' })).toHaveLength(2);
    expect(screen.getByText('EUR 21.00')).toBeInTheDocument();
  });

  it('shows the bonus of a customer the API leaves out as unknown', async () => {
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [{ ...none, bonusChf: undefined }] });

    renderOverview();

    const item = await waitFor(() => customerItem('0xnone'));
    expect(cellValue(item, 'Bonus')).toHaveTextContent(/^-$/);
    expect(cellValue(item, 'Commission')).toHaveTextContent(/^EUR 0\.00$/);
  });

  it('shows a fee assigned after an earlier fee was charged together with that earlier charge', async () => {
    const reassigned: PartnerCustomer = {
      ...assigned,
      address: '0xreassigned',
      onboardingFee: {
        state: PartnerOnboardingFeeState.ASSIGNED,
        amount: 800,
        chargeCount: 1,
        charges: [{ transactionId: 210, date: DATE, amount: 400 }],
      },
    };
    mockGetCustomers.mockResolvedValue({ total: 2, customers: [reassigned, assigned] });

    renderOverview();

    const item = await waitFor(() => customerItem('0xreassigned'));
    // The assigned fee B is not yet charged; the earlier fee A was, on its transaction, which the details name.
    expect(cellValue(item, 'Onboarding fee')).toHaveTextContent(/^Assigned, not yet chargedCHF 800Charged$/);
    mockGetCustomer.mockResolvedValue({ ...emptyDetail, address: '0xreassigned' });
    const panel = await openDetails(item);
    expect(within(panel).getByText('Assigned, not yet charged')).toBeInTheDocument();
    expect(within(panel).getByText('Charged')).toBeInTheDocument();
    expect(charges(item)).toEqual(['CHF 400 on transaction 210 (01.12.2026)']);
    // One charge is no repeated charge.
    expect(within(item).queryByText(/was charged/)).toBeNull();
    expect(within(item).queryByTestId('partner-customer-repeated-charge')).toBeNull();
    // A fee assigned without any earlier charge shows no charge.
    expect(cellValue(customerItem('0xassigned'), 'Onboarding fee')).toHaveTextContent(
      /^Assigned, not yet chargedCHF 800$/,
    );
    expect(charges(customerItem('0xassigned'))).toEqual([]);
  });

  it('shows a fee removed after it was charged as not assigned together with that charge', async () => {
    const removedAfterCharge: PartnerCustomer = {
      ...none,
      address: '0xremoved',
      onboardingFee: {
        state: PartnerOnboardingFeeState.NOT_ASSIGNED,
        chargeCount: 1,
        charges: [{ transactionId: 210, date: DATE, amount: 400 }],
      },
    };
    mockGetCustomers.mockResolvedValue({ total: 2, customers: [removedAfterCharge, none] });

    renderOverview();

    // No fee is assigned any more, but the customer paid one: the row names both, never "never charged" alone.
    const item = await waitFor(() => customerItem('0xremoved'));
    expect(cellValue(item, 'Onboarding fee')).toHaveTextContent(/^Not assignedCharged$/);
    expect(within(item).queryByTestId('partner-customer-repeated-charge')).toBeNull();
    // A customer that never paid shows the state alone.
    expect(cellValue(customerItem('0xnone'), 'Onboarding fee')).toHaveTextContent(/^Not assigned$/);

    mockGetCustomer.mockResolvedValue({ ...emptyDetail, address: '0xremoved' });
    const panel = await openDetails(item);
    expect(within(panel).getByText('Not assigned')).toBeInTheDocument();
    expect(within(panel).getByText('Charged')).toBeInTheDocument();
    expect(charges(item)).toEqual(['CHF 400 on transaction 210 (01.12.2026)']);
  });

  it('shows a fee assigned after an earlier charge whose transaction the API does not report', async () => {
    const reassignedWithoutCharge: PartnerCustomer = {
      ...assigned,
      address: '0xreassignedwithoutcharge',
      onboardingFee: { state: PartnerOnboardingFeeState.ASSIGNED, amount: 800, chargeCount: 1, charges: [] },
    };
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [reassignedWithoutCharge] });

    renderOverview();

    const item = await waitFor(() => customerItem('0xreassignedwithoutcharge'));
    // The earlier charge is known by its count only, so it names the state without amount or transaction.
    expect(cellValue(item, 'Onboarding fee')).toHaveTextContent(/^Assigned, not yet chargedCHF 800Charged$/);
    expect(charges(item)).toEqual([]);
    // One charge is no repeated charge.
    expect(within(item).queryByText(/was charged/)).toBeNull();
  });

  it('shows every charge of a customer charged twice with different fees, in the order the API sends them', async () => {
    // Fee A (CHF 400) was charged on transaction 210, then fee B (CHF 800) on transaction 230. The API sends the
    // charges oldest first; the list shows them in that order and does not re-order them.
    const chargedTwice: PartnerCustomer = {
      ...charged,
      address: '0xchargedtwice',
      onboardingFee: {
        state: PartnerOnboardingFeeState.CHARGED,
        amount: 800,
        chargeCount: 2,
        charges: [
          { transactionId: 210, date: DATE, amount: 400 },
          { transactionId: 230, date: '2026-12-05T10:00:00.000Z', amount: 800 },
        ],
      },
    };
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [chargedTwice] });

    renderOverview();

    const item = await waitFor(() => customerItem('0xchargedtwice'));
    expect(within(item).getByText('Charged')).toBeInTheDocument();
    expect(within(item).getByText('Charged 2 times')).toBeInTheDocument();
    mockGetCustomer.mockResolvedValue({ ...emptyDetail, address: '0xchargedtwice' });
    await openDetails(item);
    expect(charges(item)).toEqual([
      'CHF 400 on transaction 210 (01.12.2026)',
      'CHF 800 on transaction 230 (05.12.2026)',
    ]);
    expect(within(item).getByText('The onboarding fee was charged 2 times.')).toBeInTheDocument();
  });

  it('lists every earlier charge next to a fee assigned after two charged fees, in the order the API sends them', async () => {
    // Two charges on the same date, sent by the API oldest first: the list keeps that order.
    const reassignedTwice: PartnerCustomer = {
      ...assigned,
      address: '0xreassignedtwice',
      onboardingFee: {
        state: PartnerOnboardingFeeState.ASSIGNED,
        amount: 900,
        chargeCount: 2,
        charges: [
          { transactionId: 210, date: DATE, amount: 400 },
          { transactionId: 230, date: DATE, amount: 800 },
        ],
      },
    };
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [reassignedTwice] });

    renderOverview();

    const item = await waitFor(() => customerItem('0xreassignedtwice'));
    expect(within(item).getByText('Assigned, not yet charged')).toBeInTheDocument();
    expect(within(item).getByText('CHF 900')).toBeInTheDocument();
    expect(within(item).getByText('Charged')).toBeInTheDocument();
    expect(within(item).getByText('Charged 2 times')).toBeInTheDocument();
    mockGetCustomer.mockResolvedValue({ ...emptyDetail, address: '0xreassignedtwice' });
    await openDetails(item);
    expect(charges(item)).toEqual([
      'CHF 400 on transaction 210 (01.12.2026)',
      'CHF 800 on transaction 230 (01.12.2026)',
    ]);
    expect(within(item).getByText('The onboarding fee was charged 2 times.')).toBeInTheDocument();
  });

  describe('a long wallet address', () => {
    const LONG = '0x1234567890abcdef1234567890abcdef12345678';
    const long: PartnerCustomer = { ...charged, address: LONG };

    function longItem(): HTMLElement {
      return screen.getAllByTestId('partner-customer')[0];
    }

    it('shortens it in the row, keeps it whole for a screen reader, the tooltip, the search and the details', async () => {
      mockGetCustomers.mockResolvedValue({ total: 2, customers: [long, none] });
      mockGetCommission.mockResolvedValue({
        ...summary,
        commissions: [{ ...summary.commissions[1], customerAddress: LONG }],
      });

      renderOverview();

      const item = await waitFor(longItem);
      const shown = within(item).getByText('0x123456…345678');
      expect(shown).toHaveAttribute('aria-hidden', 'true');
      expect(shown.parentElement).toHaveAttribute('title', LONG);
      expect(shown.parentElement).toHaveClass('whitespace-nowrap');
      expect(within(item).getByText(LONG, { selector: 'span' })).toHaveClass('sr-only');
      expect(item).toHaveTextContent(LONG);
      // The commission list shortens it the same way.
      expect(await screen.findAllByText('0x123456…345678')).toHaveLength(2);

      // The search compares the full address, also a part the row does not show.
      fireEvent.change(screen.getByRole('searchbox', { name: 'Search customers' }), {
        target: { value: '90ABCDEF1234567890' },
      });
      expect(screen.getAllByTestId('partner-customer')).toHaveLength(1);

      mockGetCustomer.mockResolvedValue({ ...emptyDetail, address: LONG });
      const panel = await openDetails(item);
      expect(within(panel).getByText(LONG, { selector: 'code' })).toBeInTheDocument();
    });

    it('keeps a short address as it is', () => {
      expect(shortAddress('0x12345678901234')).toBe('0x12345678901234');
      expect(shortAddress('0x123456789012345')).toBe('0x123456…012345');
    });

    it('copies the full address from the row and from the details, and says so for a moment', async () => {
      jest.useFakeTimers();
      try {
        mockGetCustomers.mockResolvedValue({ total: 1, customers: [long] });
        mockGetCustomer.mockResolvedValue({ ...emptyDetail, address: LONG });

        renderOverview();

        const item = await waitFor(longItem);
        fireEvent.click(within(item).getByRole('button', { name: 'Copy address' }));
        expect(mockCopy).toHaveBeenCalledWith(LONG);
        expect(within(item).getByRole('button', { name: 'Address copied' })).toHaveAttribute('title', 'Address copied');
        // A polite live region announces it to a screen reader.
        const status = screen.getByTestId('partner-copy-status');
        expect(status).toHaveAttribute('aria-live', 'polite');
        expect(status).toHaveTextContent(/^Address copied$/);

        act(() => {
          jest.advanceTimersByTime(ADDRESS_COPIED_MS);
        });
        expect(within(item).getByRole('button', { name: 'Copy address' })).toBeInTheDocument();
        expect(status).toBeEmptyDOMElement();

        fireEvent.click(within(item).getByRole('button', { name: 'Show details' }));
        await act(async () => undefined);
        const buttons = within(item).getAllByRole('button', { name: 'Copy address' });
        expect(buttons).toHaveLength(2);
        fireEvent.click(buttons[1]);
        expect(mockCopy).toHaveBeenCalledTimes(2);
        expect(within(item).getAllByRole('button', { name: 'Address copied' })).toHaveLength(2);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  it('hands the customer to the screen for assigning and the address for removing, and offers neither while saving', async () => {
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [assigned] });

    const { onAssign, onRemove, rerender } = renderOverview();
    const item = await waitFor(() => customerItem('0xassigned'));

    fireEvent.click(within(item).getByRole('button', { name: 'Assign fee' }));
    fireEvent.click(within(item).getByRole('button', { name: 'Remove fee' }));

    expect(onAssign).toHaveBeenCalledWith(assigned);
    expect(onRemove).toHaveBeenCalledWith('0xassigned');

    rerender(<PartnerCustomerOverview reloadKey={0} isSaving onAssign={onAssign} onRemove={onRemove} />);
    expect(within(customerItem('0xassigned')).getByRole('button', { name: 'Assign fee' })).toBeDisabled();
    expect(within(customerItem('0xassigned')).getByRole('button', { name: 'Remove fee' })).toBeDisabled();
  });

  it('shows a loading state until the customers arrive', async () => {
    const list = deferred<{ total: number; customers: PartnerCustomer[] }>();
    mockGetCustomers.mockReturnValue(list.promise);

    renderOverview();

    expect(screen.getByRole('status')).toHaveTextContent('Loading your customers…');
    await act(async () => {
      list.resolve({ total: 1, customers: [none] });
    });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('0xnone', { selector: 'p' })).toBeInTheDocument();
  });

  it('offers to retry a failed first load and loads the customers and the commission again', async () => {
    mockGetCustomers
      .mockRejectedValueOnce({ statusCode: 500, message: 'Database down' })
      .mockResolvedValueOnce({ total: 1, customers: [none] });

    renderOverview();

    expect(await screen.findByText('Database down')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('0xnone', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Database down')).toBeNull();
    expect(mockGetCustomers).toHaveBeenCalledTimes(2);
    expect(mockGetCommission).toHaveBeenCalledTimes(2);
  });

  it('shows the buys and the commission of a customer in a panel the toggle names and controls', async () => {
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [charged] });
    mockGetCustomer.mockResolvedValue(detail);

    renderOverview();
    const item = await waitFor(() => customerItem('0xcharged'));
    const toggle = within(item).getByRole('button', { name: 'Show details' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // A square icon button without the text padding of the row buttons, so its icon keeps its size.
    expect(toggle.className).toMatch(/\bw-9\b/);
    expect(toggle.className).not.toMatch(/\bpx-3\b/);

    fireEvent.click(toggle);

    expect(await within(item).findByText('Paid out')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAccessibleName('Hide details');
    const panel = document.getElementById(toggle.getAttribute('aria-controls') as string) as HTMLElement;
    expect(within(panel).getByText('Paid out')).toBeInTheDocument();
  });

  describe('the search', () => {
    const withRef: PartnerCustomer = { ...none, address: '0xAbCdEf', ref: 'ABC-123' };

    function search(text: string): void {
      fireEvent.change(screen.getByRole('searchbox', { name: 'Search customers' }), { target: { value: text } });
    }

    it('finds the loaded customers by a part of the wallet address or the ref, in any case', async () => {
      mockGetCustomers.mockResolvedValue({ total: 3, customers: [charged, assigned, withRef] });

      renderOverview();
      await waitFor(() => customerItem('0xcharged'));

      search('ASSIGN');
      expect(screen.getAllByTestId('partner-customer')).toHaveLength(1);
      expect(customerItem('0xassigned')).toBeInTheDocument();

      search('abc-1');
      expect(screen.getAllByTestId('partner-customer')).toHaveLength(1);
      expect(customerItem('0xAbCdEf')).toBeInTheDocument();

      search('abcdef');
      expect(screen.getAllByTestId('partner-customer')).toHaveLength(1);

      // Blanks around the text do not count, and an empty search shows every loaded customer.
      search('  ');
      expect(screen.getAllByTestId('partner-customer')).toHaveLength(3);
      // The search sends no request.
      expect(mockGetCustomers).toHaveBeenCalledTimes(1);
    });

    it('says when no customer matches and clears the search', async () => {
      mockGetCustomers.mockResolvedValue({ total: 2, customers: [charged, assigned] });

      renderOverview();
      await waitFor(() => customerItem('0xcharged'));

      search('0xunknown');
      expect(screen.queryAllByTestId('partner-customer')).toHaveLength(0);
      expect(screen.getByText('No customer matches your search.')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
      expect(screen.getByRole('searchbox', { name: 'Search customers' })).toHaveValue('');
      expect(screen.getAllByTestId('partner-customer')).toHaveLength(2);
      expect(screen.queryByText('No customer matches your search.')).toBeNull();
    });

    it('says that it covers only the loaded customers while more can be loaded', async () => {
      mockGetCustomers
        .mockResolvedValueOnce({ total: 2, customers: [charged] })
        .mockResolvedValueOnce({ total: 2, customers: [assigned] });

      renderOverview();
      await waitFor(() => customerItem('0xcharged'));
      const hint = 'The search covers the 1 loaded customers. Show more to search all 2.';
      expect(screen.queryByText(hint)).toBeNull();

      search('0xassigned');
      expect(screen.getByText(hint)).toBeInTheDocument();
      expect(screen.getByText('No customer matches your search.')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      expect(await screen.findByText('0xassigned', { selector: 'p' })).toBeInTheDocument();
      expect(screen.queryByText(hint)).toBeNull();
    });
  });

  it('says so when the partner has no customers and no commission', async () => {
    mockGetCustomers.mockResolvedValue({ total: 0, customers: [] });
    mockGetCommission.mockResolvedValue({ ...summary, commissions: [] });

    renderOverview();

    expect(await screen.findByText('You have no customers yet.')).toBeInTheDocument();
    expect(await screen.findByText('No commission yet.')).toBeInTheDocument();
  });

  it('loads the next page and appends it', async () => {
    mockGetCustomers
      .mockResolvedValueOnce({ total: 2, customers: [charged] })
      .mockResolvedValueOnce({ total: 2, customers: [assigned] });

    renderOverview();

    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));

    expect(await screen.findByText('0xassigned', { selector: 'p' })).toBeInTheDocument();
    expect(mockGetCustomers).toHaveBeenLastCalledWith(1, PARTNER_CUSTOMER_PAGE_SIZE);
    expect(screen.getByText('0xcharged', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('reports a failed next page and clears the message when the next attempt succeeds', async () => {
    mockGetCustomers
      .mockResolvedValueOnce({ total: 2, customers: [charged] })
      .mockRejectedValueOnce({ statusCode: 500, message: 'Database down' })
      .mockResolvedValueOnce({ total: 2, customers: [assigned] });

    renderOverview();
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));

    expect(await screen.findByText('Database down')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show more' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));

    expect(await screen.findByText('0xassigned', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Database down')).toBeNull();
    expect(mockGetCustomers).toHaveBeenLastCalledWith(1, PARTNER_CUSTOMER_PAGE_SIZE);
  });

  it('drops an earlier answer for a customer that was closed and opened again', async () => {
    const first = deferred<PartnerCustomerDetail>();
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [charged] });
    mockGetCustomer.mockReturnValueOnce(first.promise).mockResolvedValueOnce(detail);

    renderOverview();
    const item = await waitFor(() => customerItem('0xcharged'));
    const toggle = (name: string) => fireEvent.click(within(item).getByRole('button', { name }));

    // A slow first request, closed and asked again: the second answer shows.
    toggle('Show details');
    toggle('Hide details');
    toggle('Show details');
    expect(await within(item).findByText('Paid out')).toBeInTheDocument();

    await act(async () => {
      first.reject({ statusCode: 500, message: 'Late failure' });
    });
    expect(screen.queryByText('Late failure')).toBeNull();
    expect(within(item).getByText('Paid out')).toBeInTheDocument();
    expect(mockGetCustomer).toHaveBeenCalledTimes(2);
  });

  it('keeps a late detail failure with its own customer', async () => {
    const first = deferred<PartnerCustomerDetail>();
    mockGetCustomers.mockResolvedValue({ total: 2, customers: [charged, assigned] });
    mockGetCustomer.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ ...detail, address: '0xassigned' });

    renderOverview();
    const chargedItem = await waitFor(() => customerItem('0xcharged'));
    fireEvent.click(within(chargedItem).getByRole('button', { name: 'Show details' }));
    const assignedItem = customerItem('0xassigned');
    fireEvent.click(within(assignedItem).getByRole('button', { name: 'Show details' }));
    expect(await within(assignedItem).findByText('Paid out')).toBeInTheDocument();

    await act(async () => {
      first.reject({ statusCode: 500, message: 'Details of 0xcharged failed' });
    });
    expect(screen.queryByText('Details of 0xcharged failed')).toBeNull();

    // Opening the first customer again asks again instead of keeping the failure.
    mockGetCustomer.mockResolvedValueOnce(detail);
    fireEvent.click(within(chargedItem).getByRole('button', { name: 'Show details' }));
    expect(await within(chargedItem).findByText('Paid out')).toBeInTheDocument();
    expect(mockGetCustomer).toHaveBeenCalledTimes(3);
  });

  it('shows the buys and the commission of a customer and hides them again without a new request', async () => {
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [charged] });
    mockGetCustomer.mockResolvedValue({ ...detail, commissions: [] });

    renderOverview();
    const item = await waitFor(() => customerItem('0xcharged'));

    fireEvent.click(within(item).getByRole('button', { name: 'Show details' }));

    expect(await within(item).findByText('Paid out')).toBeInTheDocument();
    expect(mockGetCustomer).toHaveBeenCalledWith('0xcharged');
    // The de-CH thousands separator depends on the ICU data of Node, so build it like the component does.
    const buyAmount = (1000).toLocaleString('de-CH', { maximumFractionDigits: 8 });
    expect(within(item).getByText(`${buyAmount} CHF`)).toBeInTheDocument();
    expect(within(item).getByText('Pending')).toBeInTheDocument();
    expect(within(item).getByText('Fee: 412.5 CHF')).toBeInTheDocument();
    expect(within(item).getByText('Fee: -')).toBeInTheDocument();
    expect(within(item).getByText('Commission: EUR 4.75')).toBeInTheDocument();
    expect(within(item).getByText('Commission: -')).toBeInTheDocument();
    expect(within(item).getAllByText('Onboarding fee charged')).toHaveLength(1);
    expect(within(item).getByText('No commission yet.')).toBeInTheDocument();

    fireEvent.click(within(item).getByRole('button', { name: 'Hide details' }));
    expect(within(item).queryByText('Paid out')).toBeNull();

    fireEvent.click(within(item).getByRole('button', { name: 'Show details' }));
    expect(await within(item).findByText('Paid out')).toBeInTheDocument();
    expect(mockGetCustomer).toHaveBeenCalledTimes(1);
  });

  it('shows a customer without buys and with a commission', async () => {
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [charged] });
    mockGetCustomer.mockResolvedValue({
      ...detail,
      transactions: [],
      commissions: [...detail.commissions, { id: 3, date: DATE, amount: 0.5, state: PartnerCommissionState.FAILED }],
    });

    renderOverview();
    const item = await waitFor(() => customerItem('0xcharged'));
    fireEvent.click(within(item).getByRole('button', { name: 'Show details' }));

    expect(await within(item).findByText('No buys yet.')).toBeInTheDocument();
    const panel = within(item).getByText('No buys yet.').parentElement as HTMLElement;
    expect(within(panel).getByText('CHF 103.12')).toBeInTheDocument();
    expect(within(panel).getByText('0.00118 BTC')).toBeInTheDocument();
    // An amount without its asset, and a commission without a CHF value.
    expect(within(panel).getByText('0.5')).toBeInTheDocument();
    expect(within(panel).getByText('-')).toBeInTheDocument();
    expect(within(panel).getByText('Failed')).toBeInTheDocument();
  });

  it('shows a buy whose refund is approved but not yet sent as return pending', async () => {
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [charged] });
    mockGetCustomer.mockResolvedValue({
      ...detail,
      transactions: [{ ...detail.transactions[0], state: PartnerTransactionState.RETURN_PENDING }],
    });

    renderOverview();
    const item = await waitFor(() => customerItem('0xcharged'));
    fireEvent.click(within(item).getByRole('button', { name: 'Show details' }));

    expect(await within(item).findByText('Return pending')).toBeInTheDocument();
    expect(within(item).queryByText('Returned')).toBeNull();
    expect(within(item).queryByText('Pending')).toBeNull();
  });

  it('reports failed details of a customer', async () => {
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [charged] });
    mockGetCustomer.mockRejectedValue({ statusCode: 404, message: 'Customer not found' });

    renderOverview();
    const item = await waitFor(() => customerItem('0xcharged'));
    fireEvent.click(within(item).getByRole('button', { name: 'Show details' }));

    expect(await within(item).findByText('Customer not found')).toBeInTheDocument();
  });

  it('translates the switched-off API and falls back to its own sentence for an error without a message', async () => {
    mockGetCustomers.mockRejectedValue({ statusCode: 404, message: 'Not Found' });
    mockGetCommission.mockRejectedValue({ statusCode: 500 });

    renderOverview();

    expect(await screen.findByText(API_OFF_TRANSLATED)).toBeInTheDocument();
    expect(await screen.findByText('Failed to load your commission')).toBeInTheDocument();
  });

  it('reloads when the screen raises the key and drops the answers of the earlier load', async () => {
    const first = deferred<{ total: number; customers: PartnerCustomer[] }>();
    const firstCommission = deferred<PartnerCommissionSummary>();
    mockGetCustomers.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ total: 1, customers: [assigned] });
    mockGetCommission
      .mockReturnValueOnce(firstCommission.promise)
      .mockResolvedValueOnce({ ...summary, completeChf: 1 });

    const { rerender, onAssign, onRemove } = renderOverview();
    await waitFor(() => expect(mockGetCustomers).toHaveBeenCalledTimes(1));

    rerender(<PartnerCustomerOverview reloadKey={1} isSaving={false} onAssign={onAssign} onRemove={onRemove} />);
    expect(await screen.findByText('0xassigned', { selector: 'p' })).toBeInTheDocument();
    expect(await screen.findByText('CHF 1.00', { selector: 'dd' })).toBeInTheDocument();

    await act(async () => {
      first.resolve({ total: 1, customers: [charged] });
      firstCommission.resolve(summary);
    });
    expect(screen.queryByText('0xcharged', { selector: 'p' })).toBeNull();
    expect(screen.getByText('CHF 1.00', { selector: 'dd' })).toBeInTheDocument();
  });

  it('drops failures of an earlier load', async () => {
    const first = deferred<{ total: number; customers: PartnerCustomer[] }>();
    const firstCommission = deferred<PartnerCommissionSummary>();
    mockGetCustomers.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ total: 0, customers: [] });
    mockGetCommission.mockReturnValueOnce(firstCommission.promise).mockResolvedValueOnce(summary);

    const { rerender, onAssign, onRemove } = renderOverview();
    await waitFor(() => expect(mockGetCustomers).toHaveBeenCalledTimes(1));
    rerender(<PartnerCustomerOverview reloadKey={1} isSaving={false} onAssign={onAssign} onRemove={onRemove} />);
    expect(await screen.findByText('You have no customers yet.')).toBeInTheDocument();

    await act(async () => {
      first.reject({ statusCode: 500, message: 'Old failure' });
      firstCommission.reject({ statusCode: 500, message: 'Old commission failure' });
    });
    expect(screen.queryByTestId('error-hint')).toBeNull();
  });

  it('drops a next page and details that arrive after a reload', async () => {
    const more = deferred<{ total: number; customers: PartnerCustomer[] }>();
    const moreFailure = deferred<{ total: number; customers: PartnerCustomer[] }>();
    const details = deferred<PartnerCustomerDetail>();
    const detailFailure = deferred<PartnerCustomerDetail>();
    mockGetCustomers
      .mockResolvedValueOnce({ total: 3, customers: [charged] })
      .mockReturnValueOnce(more.promise)
      .mockResolvedValueOnce({ total: 3, customers: [charged] })
      .mockReturnValueOnce(moreFailure.promise)
      .mockResolvedValueOnce({ total: 3, customers: [charged] });
    mockGetCustomer.mockReturnValueOnce(details.promise).mockReturnValueOnce(detailFailure.promise);

    const { rerender, onAssign, onRemove } = renderOverview();
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    fireEvent.click(within(customerItem('0xcharged')).getByRole('button', { name: 'Show details' }));
    rerender(<PartnerCustomerOverview reloadKey={1} isSaving={false} onAssign={onAssign} onRemove={onRemove} />);
    await waitFor(() => expect(mockGetCustomers).toHaveBeenCalledTimes(3));

    await act(async () => {
      more.resolve({ total: 3, customers: [assigned] });
      details.resolve(detail);
    });
    expect(screen.queryByText('0xassigned', { selector: 'p' })).toBeNull();
    expect(screen.queryByText('Paid out', { selector: 'span' })).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    fireEvent.click(within(customerItem('0xcharged')).getByRole('button', { name: 'Show details' }));
    rerender(<PartnerCustomerOverview reloadKey={2} isSaving={false} onAssign={onAssign} onRemove={onRemove} />);
    await waitFor(() => expect(mockGetCustomers).toHaveBeenCalledTimes(5));

    await act(async () => {
      moreFailure.reject({ statusCode: 500, message: 'Old page failure' });
      detailFailure.reject({ statusCode: 500, message: 'Old detail failure' });
    });
    expect(screen.queryByTestId('error-hint')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Show more' })).toBeEnabled();
  });

  it('drops the earlier list when the reload of the customers fails, and pages again from the start', async () => {
    const reload = deferred<{ total: number; customers: PartnerCustomer[] }>();
    mockGetCustomers
      .mockResolvedValueOnce({ total: 2, customers: [charged] })
      .mockReturnValueOnce(reload.promise)
      .mockResolvedValueOnce({ total: 2, customers: [assigned] });

    const { rerender, onAssign, onRemove } = renderOverview();
    expect(await screen.findByText('0xcharged', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument();

    rerender(<PartnerCustomerOverview reloadKey={1} isSaving={false} onAssign={onAssign} onRemove={onRemove} />);
    await waitFor(() => expect(mockGetCustomers).toHaveBeenCalledTimes(2));
    await act(async () => {
      reload.reject({ statusCode: 500, message: 'Reload failed' });
    });

    expect(await screen.findByText('Reload failed')).toBeInTheDocument();
    expect(screen.queryByText('0xcharged', { selector: 'p' })).toBeNull();
    expect(screen.queryByTestId('partner-customer')).toBeNull();
    expect(screen.queryByText('You have no customers yet.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();

    // The next reload asks for the first page again, not for the page after the dropped list.
    rerender(<PartnerCustomerOverview reloadKey={2} isSaving={false} onAssign={onAssign} onRemove={onRemove} />);
    expect(await screen.findByText('0xassigned', { selector: 'p' })).toBeInTheDocument();
    expect(mockGetCustomers).toHaveBeenLastCalledWith(0, PARTNER_CUSTOMER_PAGE_SIZE);
    expect(screen.queryByText('Reload failed')).toBeNull();
  });

  it('drops the earlier commission sums when the reload of the commission fails', async () => {
    const reload = deferred<PartnerCommissionSummary>();
    mockGetCustomers.mockResolvedValue({ total: 1, customers: [none] });
    mockGetCommission.mockResolvedValueOnce(summary).mockReturnValueOnce(reload.promise);

    const { rerender, onAssign, onRemove } = renderOverview();
    expect(await screen.findByText('CHF 123.12', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText('Referral credit payout')).toBeInTheDocument();

    rerender(<PartnerCustomerOverview reloadKey={1} isSaving={false} onAssign={onAssign} onRemove={onRemove} />);
    await waitFor(() => expect(mockGetCommission).toHaveBeenCalledTimes(2));
    await act(async () => {
      reload.reject({ statusCode: 500, message: 'Commission reload failed' });
    });

    expect(await screen.findByText('Commission reload failed')).toBeInTheDocument();
    expect(screen.queryByText('CHF 123.12', { selector: 'dd' })).toBeNull();
    expect(screen.queryByText('EUR 21.00')).toBeNull();
    expect(screen.queryByText('Referral credit payout')).toBeNull();
    expect(screen.queryByText('Total')).toBeNull();
    // The customer list of the same reload is still shown.
    expect(await screen.findByText('0xnone', { selector: 'p' })).toBeInTheDocument();
  });

  it('changes nothing when the answers arrive after the overview is gone', async () => {
    const list = deferred<{ total: number; customers: PartnerCustomer[] }>();
    const commission = deferred<PartnerCommissionSummary>();
    mockGetCustomers.mockReturnValue(list.promise);
    mockGetCommission.mockReturnValue(commission.promise);
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    const { unmount } = renderOverview();
    unmount();

    await act(async () => {
      list.resolve({ total: 1, customers: [charged] });
      commission.resolve(summary);
    });

    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  // The API's account-wide overview covers every ref of the partner's account and sends the attribution, the
  // account count, the commission per ref, the fee capability per customer and the history totals.
  describe('the account-wide overview', () => {
    const own: PartnerCustomer = { ...charged, ref: 'OWN-REF', canManageOnboardingFee: true };
    const legacy: PartnerCustomer = { ...assigned, ref: '000-044', canManageOnboardingFee: false };
    const accountSummary: PartnerCommissionSummary = {
      ...summary,
      commissions: [
        { ...summary.commissions[0], ref: '000-044' },
        { ...summary.commissions[1], ref: 'OWN-REF' },
      ],
      commissionTotal: 3,
      refs: [
        { ref: 'OWN-REF', address: '0xpartner', totalChf: 103.12, openCreditEur: 15, completeChf: 103.12 },
        { ref: '000-044', address: '0xlegacywallet', openCreditEur: 6 },
      ],
    };
    const olderCommission = { id: 0, date: DATE, amountChf: 5, state: PartnerCommissionState.FAILED, ref: 'OWN-REF' };
    const accountDetail: PartnerCustomerDetail = {
      ...detail,
      ref: 'OWN-REF',
      transactions: [detail.transactions[0]],
      transactionTotal: 2,
      commissions: [{ ...summary.commissions[1], ref: 'OWN-REF' }],
      commissionTotal: 1,
    };

    it('counts wallets and accounts apart, names every ref and offers the fee actions only where allowed', async () => {
      mockGetCustomers.mockResolvedValue({ total: 2, accountTotal: 1, customers: [own, legacy] });
      mockGetCommission.mockResolvedValue(accountSummary);

      renderOverview();

      expect(await screen.findByText('Wallets: 2, customer accounts: 1')).toBeInTheDocument();
      expect(within(customerItem('0xcharged')).getByText('Ref: OWN-REF')).toBeInTheDocument();
      expect(within(customerItem('0xcharged')).getByRole('button', { name: 'Assign fee' })).toBeEnabled();
      expect(within(customerItem('0xcharged')).getByRole('button', { name: 'Remove fee' })).toBeEnabled();
      expect(
        within(customerItem('0xcharged')).queryByText(
          'The onboarding fee of this customer is managed through its ref.',
        ),
      ).toBeNull();
      expect(within(customerItem('0xassigned')).getByText('Ref: 000-044')).toBeInTheDocument();
      expect(within(customerItem('0xassigned')).queryByRole('button', { name: 'Assign fee' })).toBeNull();
      expect(within(customerItem('0xassigned')).queryByRole('button', { name: 'Remove fee' })).toBeNull();
      // The details stay available for a customer of another ref.
      expect(within(customerItem('0xassigned')).getByRole('button', { name: 'Show details' })).toBeEnabled();
      // The row says it in a few words; the details give the reason in full.
      expect(within(customerItem('0xassigned')).getByText('Managed via ref')).toBeInTheDocument();
      expect(
        within(customerItem('0xassigned')).queryByText(
          'The onboarding fee of this customer is managed through its ref.',
        ),
      ).toBeNull();
      expect(within(customerItem('0xcharged')).queryByText('Managed via ref')).toBeNull();
      mockGetCustomer.mockResolvedValue({ ...emptyDetail, address: '0xassigned' });
      await openDetails(customerItem('0xassigned'));
      expect(
        within(customerItem('0xassigned')).getByText('The onboarding fee of this customer is managed through its ref.'),
      ).toBeInTheDocument();

      // CHF rewards and EUR credit per ref, next to the account sums.
      expect((await screen.findAllByTestId('partner-ref-commission')).map((item) => item.textContent)).toEqual([
        'OWN-REF: total CHF 103.12, credit not yet paid out EUR 15.00',
        '000-044: total -, credit not yet paid out EUR 6.00',
      ]);
      expect(screen.getByText('Commission per ref')).toBeInTheDocument();
      expect(screen.getAllByText('Ref: 000-044', { selector: 'span' })).toHaveLength(1);
      expect(screen.getAllByText('Ref: OWN-REF', { selector: 'span' })).toHaveLength(1);
    });

    it('shows no account count without customers', async () => {
      mockGetCustomers.mockResolvedValue({ total: 0, accountTotal: 0, customers: [] });

      renderOverview();

      expect(await screen.findByText('You have no customers yet.')).toBeInTheDocument();
      expect(screen.queryByText(/customer accounts:/)).toBeNull();
    });

    it('takes the account count of the next page', async () => {
      mockGetCustomers
        .mockResolvedValueOnce({ total: 2, accountTotal: 2, customers: [own] })
        .mockResolvedValueOnce({ total: 2, accountTotal: 1, customers: [legacy] });

      renderOverview();
      fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));

      expect(await screen.findByText('Wallets: 2, customer accounts: 1')).toBeInTheDocument();
    });

    it('pages through the commissions with the sums of the newest page', async () => {
      mockGetCustomers.mockResolvedValue({ total: 0, customers: [] });
      mockGetCommission
        .mockResolvedValueOnce(accountSummary)
        .mockResolvedValueOnce({ ...accountSummary, totalChf: 128.12, commissions: [olderCommission] });

      renderOverview();
      fireEvent.click(await screen.findByRole('button', { name: 'Show more commissions' }));

      expect(mockGetCommission).toHaveBeenLastCalledWith({ skip: 2, take: PARTNER_HISTORY_PAGE_SIZE });
      expect(await screen.findByText('CHF 5.00')).toBeInTheDocument();
      expect(screen.getByText('CHF 128.12', { selector: 'dd' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Show more commissions' })).toBeNull();
    });

    it('keeps the loaded commissions when the next page fails', async () => {
      mockGetCustomers.mockResolvedValue({ total: 0, customers: [] });
      mockGetCommission
        .mockResolvedValueOnce(accountSummary)
        .mockRejectedValueOnce({ statusCode: 500, message: 'Page failed' });

      renderOverview();
      fireEvent.click(await screen.findByRole('button', { name: 'Show more commissions' }));

      expect(await screen.findByText('Page failed')).toBeInTheDocument();
      expect(screen.getByText('CHF 123.12', { selector: 'dd' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show more commissions' })).toBeEnabled();
    });

    it('pages through the history of a customer', async () => {
      mockGetCustomers.mockResolvedValue({ total: 1, customers: [own] });
      mockGetCustomer.mockResolvedValueOnce(accountDetail).mockResolvedValueOnce({
        ...accountDetail,
        transactions: [detail.transactions[1]],
        commissions: [],
      });

      renderOverview();
      fireEvent.click(await screen.findByRole('button', { name: 'Show details' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Show more history' }));

      expect(mockGetCustomer).toHaveBeenLastCalledWith('0xcharged', {
        transactionSkip: 1,
        commissionSkip: 1,
        take: PARTNER_HISTORY_PAGE_SIZE,
      });
      expect(await screen.findByText('Paid out', { selector: 'span' })).toBeInTheDocument();
      expect(screen.getByText('Pending', { selector: 'span' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Show more history' })).toBeNull();
    });

    it('offers the next history page while only the commissions have more', async () => {
      mockGetCustomers.mockResolvedValue({ total: 1, customers: [own] });
      mockGetCustomer.mockResolvedValue({ ...accountDetail, transactionTotal: 1, commissionTotal: 2 });

      renderOverview();
      fireEvent.click(await screen.findByRole('button', { name: 'Show details' }));

      expect(await screen.findByRole('button', { name: 'Show more history' })).toBeEnabled();
    });

    it('keeps the loaded history when its next page fails', async () => {
      mockGetCustomers.mockResolvedValue({ total: 1, customers: [own] });
      mockGetCustomer
        .mockResolvedValueOnce(accountDetail)
        .mockRejectedValueOnce({ statusCode: 500, message: 'History failed' });

      renderOverview();
      fireEvent.click(await screen.findByRole('button', { name: 'Show details' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Show more history' }));

      expect(await screen.findByText('History failed')).toBeInTheDocument();
      expect(screen.getByText('Pending', { selector: 'span' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show more history' })).toBeEnabled();
    });

    it('shows an entry the next page repeats only once, also for commissions, buys and customers', async () => {
      // A commission, a buy and a customer booked meanwhile push the last loaded entry into the next page again.
      // Each total grows by the entry booked meanwhile; the paging continues at the API offset and ends there.
      mockGetCustomers
        .mockResolvedValueOnce({ total: 2, customers: [own] })
        .mockResolvedValueOnce({ total: 3, customers: [own, legacy] });
      mockGetCommission.mockResolvedValueOnce(accountSummary).mockResolvedValueOnce({
        ...accountSummary,
        commissionTotal: 4,
        commissions: [accountSummary.commissions[1], olderCommission],
      });
      mockGetCustomer.mockResolvedValueOnce(accountDetail).mockResolvedValueOnce({
        ...accountDetail,
        transactionTotal: 3,
        transactions: [detail.transactions[0], detail.transactions[1]],
        commissionTotal: 2,
        commissions: [accountDetail.commissions[0]],
      });
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);

      renderOverview();
      fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
      expect(await screen.findByText('0xassigned', { selector: 'p' })).toBeInTheDocument();
      expect(screen.getAllByTestId('partner-customer')).toHaveLength(2);
      expect(mockGetCustomers).toHaveBeenLastCalledWith(1, PARTNER_CUSTOMER_PAGE_SIZE);
      expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Show more commissions' }));
      expect(await screen.findByText('CHF 5.00')).toBeInTheDocument();
      expect(screen.getAllByText('0.00118 BTC')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Show more commissions' })).toBeNull();

      fireEvent.click(within(customerItem('0xcharged')).getByRole('button', { name: 'Show details' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Show more history' }));
      expect(await within(customerItem('0xcharged')).findByText('Paid out', { selector: 'span' })).toBeInTheDocument();
      expect(within(customerItem('0xcharged')).getAllByText('Pending', { selector: 'span' })).toHaveLength(1);
      expect(within(customerItem('0xcharged')).getAllByText('Complete')).toHaveLength(1);
      expect(mockGetCustomer).toHaveBeenLastCalledWith('0xcharged', {
        transactionSkip: 1,
        commissionSkip: 1,
        take: PARTNER_HISTORY_PAGE_SIZE,
      });
      expect(within(customerItem('0xcharged')).queryByRole('button', { name: 'Show more history' })).toBeNull();

      expect(consoleError).not.toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it('keeps the history page of each customer apart while both load', async () => {
      const firstPage = deferred<PartnerCustomerDetail>();
      const secondPage = deferred<PartnerCustomerDetail>();
      const other: PartnerCustomer = { ...own, address: '0xother' };
      mockGetCustomers.mockResolvedValue({ total: 2, customers: [own, other] });
      mockGetCustomer
        .mockResolvedValueOnce(accountDetail)
        .mockReturnValueOnce(firstPage.promise)
        .mockResolvedValueOnce({ ...accountDetail, address: '0xother' })
        .mockReturnValueOnce(secondPage.promise);

      renderOverview();
      fireEvent.click(
        within(await waitFor(() => customerItem('0xcharged'))).getByRole('button', { name: 'Show details' }),
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Show more history' }));
      fireEvent.click(within(customerItem('0xother')).getByRole('button', { name: 'Show details' }));
      const otherMore = await within(customerItem('0xother')).findByRole('button', { name: 'Show more history' });
      fireEvent.click(otherMore);
      await waitFor(() => expect(otherMore).toBeDisabled());

      await act(async () => {
        firstPage.resolve({ ...accountDetail, transactions: [detail.transactions[1]], commissions: [] });
      });
      // The first customer's page arrived; the second customer's button stays disabled until its own page arrives.
      expect(otherMore).toBeDisabled();

      await act(async () => {
        secondPage.resolve({ ...accountDetail, address: '0xother', transactions: [], commissions: [] });
      });
      await waitFor(() => expect(otherMore).toBeEnabled());
    });

    it('drops next pages of the commissions and the history that arrive after a reload', async () => {
      const commissionPage = deferred<PartnerCommissionSummary>();
      const commissionFailure = deferred<PartnerCommissionSummary>();
      const historyPage = deferred<PartnerCustomerDetail>();
      const historyFailure = deferred<PartnerCustomerDetail>();
      mockGetCustomers.mockResolvedValue({ total: 1, customers: [own] });
      mockGetCommission
        .mockResolvedValueOnce(accountSummary)
        .mockReturnValueOnce(commissionPage.promise)
        .mockResolvedValueOnce(accountSummary)
        .mockReturnValueOnce(commissionFailure.promise)
        .mockResolvedValueOnce(accountSummary);
      mockGetCustomer
        .mockResolvedValueOnce(accountDetail)
        .mockReturnValueOnce(historyPage.promise)
        .mockResolvedValueOnce(accountDetail)
        .mockReturnValueOnce(historyFailure.promise);

      const { rerender, onAssign, onRemove } = renderOverview();
      const startPaging = async (): Promise<void> => {
        fireEvent.click(await screen.findByRole('button', { name: 'Show more commissions' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Show details' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Show more history' }));
      };

      await startPaging();
      rerender(<PartnerCustomerOverview reloadKey={1} isSaving={false} onAssign={onAssign} onRemove={onRemove} />);
      await waitFor(() => expect(mockGetCommission).toHaveBeenCalledTimes(3));
      await act(async () => {
        commissionPage.resolve({ ...accountSummary, commissions: [olderCommission] });
        historyPage.resolve({ ...accountDetail, transactions: [detail.transactions[1]], commissions: [] });
      });
      expect(screen.queryByText('CHF 5.00')).toBeNull();

      await startPaging();
      rerender(<PartnerCustomerOverview reloadKey={2} isSaving={false} onAssign={onAssign} onRemove={onRemove} />);
      await waitFor(() => expect(mockGetCommission).toHaveBeenCalledTimes(5));
      await act(async () => {
        commissionFailure.reject({ statusCode: 500, message: 'Old commission page failure' });
        historyFailure.reject({ statusCode: 500, message: 'Old history failure' });
      });
      expect(screen.queryByTestId('error-hint')).toBeNull();
      expect(await screen.findByRole('button', { name: 'Show more commissions' })).toBeEnabled();
    });
  });
});
