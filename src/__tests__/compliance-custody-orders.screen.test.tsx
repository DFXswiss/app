// The staff list of custody orders: what a row shows, which orders can be approved, and how a load or an approval
// that fails is reported.

const mockGetCustodyOrders = jest.fn();
const mockApproveCustodyOrder = jest.fn();
let mockIsLoggedIn = true;

jest.mock('@dfx.swiss/react', () => {
  const { CustodyOrderStatus, CustodyOrderType } = jest.requireActual('@dfx.swiss/react');
  return { CustodyOrderStatus, CustodyOrderType, useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }) };
});
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: {},
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
  StyledVerticalStack: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error">{message}</div>,
}));
jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({ getCustodyOrders: mockGetCustodyOrders, approveCustodyOrder: mockApproveCustodyOrder }),
}));
jest.mock('src/hooks/guard.hook', () => ({ useAdminGuard: () => undefined }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/util/utils', () => ({ formatSwissDateTime: (value: string) => `at ${value}` }));

import { CustodyOrderStatus, CustodyOrderType } from '@dfx.swiss/react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { CustodyOrderListEntry } from 'src/dto/order.dto';
import ComplianceCustodyOrdersScreen from 'src/screens/compliance-custody-orders.screen';

function entry(values: Partial<CustodyOrderListEntry>): CustodyOrderListEntry {
  return {
    id: 1,
    type: CustodyOrderType.WITHDRAWAL,
    status: CustodyOrderStatus.CONFIRMED,
    userDataId: 7,
    userName: 'Max Muster',
    updated: '2026-12-01',
    ...values,
  } as unknown as CustodyOrderListEntry;
}

async function show(entries: CustodyOrderListEntry[]): Promise<void> {
  mockGetCustodyOrders.mockResolvedValue(entries);
  render(<ComplianceCustodyOrdersScreen />);
  await act(async () => undefined);
}

beforeEach(() => {
  mockIsLoggedIn = true;
  mockGetCustodyOrders.mockReset();
  mockApproveCustodyOrder.mockReset().mockResolvedValue(undefined);
});

describe('ComplianceCustodyOrdersScreen', () => {
  it('loads nothing before the session is there', async () => {
    mockIsLoggedIn = false;
    await show([]);
    expect(mockGetCustodyOrders).not.toHaveBeenCalled();
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
  });

  it('says so when there is no order', async () => {
    await show([]);
    expect(screen.getByText('No orders found')).toBeInTheDocument();
  });

  it('shows the transfer of an order with both, one or no side', async () => {
    await show([
      entry({ id: 1, inputAmount: 5, inputAsset: 'ZCHF', outputAmount: 4, outputAsset: 'EUR' }),
      entry({ id: 2, inputAmount: 6, inputAsset: 'ZCHF' }),
      entry({ id: 3, outputAmount: 7, outputAsset: 'EUR' }),
      entry({ id: 4 }),
    ]);

    expect(screen.getAllByRole('row').map((row) => row.children[2].textContent)).toEqual([
      'Transfer',
      '4 EUR → 5 ZCHF',
      '6 ZCHF',
      '7 EUR',
      '-',
    ]);
    expect(screen.getAllByText('at 2026-12-01')).toHaveLength(4);
  });

  it('marks a status the app does not know neutrally', async () => {
    await show([entry({ status: 'Unknown' as CustodyOrderStatus })]);
    expect(screen.getByText('Unknown')).toHaveClass('bg-dfxGray-400');
  });

  it('offers the approval only for a confirmed order that takes assets out', async () => {
    await show([
      entry({ id: 1, type: CustodyOrderType.DEPOSIT }),
      entry({ id: 2, type: CustodyOrderType.RECEIVE }),
      entry({ id: 3, status: CustodyOrderStatus.CREATED }),
    ]);
    expect(screen.queryByText('Approve')).not.toBeInTheDocument();
  });

  it('approves an order once and reads the list again', async () => {
    let finish: () => void = () => undefined;
    mockApproveCustodyOrder.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await show([entry({ id: 1 }), entry({ id: 2 })]);
    fireEvent.click(screen.getAllByText('Approve')[0]);

    expect(mockApproveCustodyOrder).toHaveBeenCalledWith(1);
    expect(screen.getByText('Approving...')).toBeDisabled();
    expect(screen.getByText('Approve')).toBeDisabled();

    await act(async () => finish());
    expect(mockGetCustodyOrders).toHaveBeenCalledTimes(2);
    expect(screen.getAllByText('Approve')).toHaveLength(2);
  });

  it.each([
    [new Error('approve boom'), 'approve boom'],
    ['refused', 'refused'],
  ])('reports a failed approval (%#)', async (error, message) => {
    mockApproveCustodyOrder.mockRejectedValue(error);
    await show([entry({})]);
    fireEvent.click(screen.getByText('Approve'));
    await act(async () => undefined);

    expect(screen.getByTestId('error')).toHaveTextContent(message);
    expect(mockGetCustodyOrders).toHaveBeenCalledTimes(1);
  });

  it('reports a failed load', async () => {
    mockGetCustodyOrders.mockRejectedValue(new Error('load boom'));
    render(<ComplianceCustodyOrdersScreen />);
    expect(await screen.findByTestId('error')).toHaveTextContent('load boom');
  });
});
