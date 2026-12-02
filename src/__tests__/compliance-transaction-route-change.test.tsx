// Wiring test: the "Change route" action of the compliance transactions tab.

const mockGetTransactionByUid = jest.fn();
const mockChangeBuyCryptoRoute = jest.fn();
const mockStopTransaction = jest.fn();
const mockRootRef: { current: HTMLElement | null } = { current: null };

jest.mock('@dfx.swiss/react', () => ({
  TransactionState: {
    FAILED: 'Failed',
    CHECK_PENDING: 'CheckPending',
    KYC_REQUIRED: 'KycRequired',
    LIMIT_EXCEEDED: 'LimitExceeded',
    UNASSIGNED: 'Unassigned',
    COMPLETED: 'Completed',
  },
  useTransaction: () => ({
    getTransactionByUid: mockGetTransactionByUid,
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledButton: ({ label, onClick, disabled, isLoading }: any) => (
    <button type="button" onClick={onClick} disabled={disabled || isLoading}>
      {label}
    </button>
  ),
  StyledLoadingSpinner: () => <div>Loading</div>,
  SpinnerSize: { SM: 'sm' },
  StyledButtonWidth: { FULL: 'full' },
  StyledButtonColor: { STURDY_WHITE: 'white', BLUE: 'blue', RED: 'red' },
}));

jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    downloadTransactionPdf: jest.fn(),
    stopTransaction: mockStopTransaction,
    resumeTransaction: jest.fn(),
    changeBuyCryptoRoute: mockChangeBuyCryptoRoute,
  }),
}));

jest.mock('src/util/compliance-helpers', () => ({
  statusBadge: (v: unknown) => v,
  boolBadge: (v: unknown) => String(v),
  formatDate: (v: string) => v,
  DetailRow: () => null,
  TransactionDetailRows: () => null,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_key: string, value: string) => value,
  }),
}));

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({
    rootRef: mockRootRef,
    modalRootRef: { current: null },
  }),
}));

jest.mock('src/components/compliance/chargeback-modal', () => ({
  ChargebackModal: ({ isOpen, onSuccess }: any) =>
    isOpen ? (
      <button type="button" onClick={onSuccess}>
        Refund succeeds
      </button>
    ) : null,
}));

jest.mock('src/components/compliance/recall-modal', () => ({
  RecallModal: () => null,
}));

jest.mock('src/components/compliance/recall-details-modal', () => ({
  RecallDetailsModal: () => null,
}));

import type { Transaction } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { TransactionsTable } from 'src/components/compliance/transactions-tab';
import type { BuyRouteInfo, TransactionInfo } from 'src/hooks/compliance.hook';

const pendingTx: TransactionInfo = {
  id: 501,
  uid: 'T-ROUTE-PENDING',
  type: 'BuyCrypto',
  sourceType: 'BankTx',
  buyCryptoId: 601,
  buyCryptoIsComplete: false,
  buyCryptoHasBatch: false,
  buyCryptoHasChargeback: false,
  buyCryptoStatus: 'MissingLiquidity',
  isCompleted: false,
  created: '2026-08-01T10:00:00Z',
};

const routes: BuyRouteInfo[] = [
  {
    id: 701,
    bankUsage: 'AAAA-BBBB-CCCC',
    assetName: 'BTC',
    blockchain: 'Lightning',
    volume: 0,
    active: true,
    created: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 702,
    bankUsage: 'DDDD-EEEE-FFFF',
    assetName: 'BTC',
    blockchain: 'Bitcoin',
    volume: 0,
    active: true,
    created: '2026-01-02T00:00:00.000Z',
  },
  {
    id: 703,
    bankUsage: 'GGGG-HHHH-IIII',
    assetName: 'ETH',
    blockchain: 'Ethereum',
    volume: 0,
    active: false,
    created: '2026-01-03T00:00:00.000Z',
  },
];

interface RenderOptions {
  rows?: TransactionInfo[];
  buyRoutes?: BuyRouteInfo[];
  canPerformActions?: boolean;
  onStatusChanged?: () => void;
}

function renderTable({
  rows = [pendingTx],
  buyRoutes = routes,
  canPerformActions,
  onStatusChanged,
}: RenderOptions = {}) {
  function Wrapper() {
    const [expandedTxUid, setExpandedTxUid] = useState<string | undefined>();
    return (
      <TransactionsTable
        transactions={rows}
        bankTxs={[]}
        cryptoInputs={[]}
        bankDatas={[]}
        buyRoutes={buyRoutes}
        userData={{ id: 1 } as any}
        userDataId={1}
        canPerformActions={canPerformActions}
        onExpandBankTx={jest.fn()}
        onExpandCryptoInput={jest.fn()}
        onExpandBankData={jest.fn()}
        onExpandFiatOutput={jest.fn()}
        onExpandTxUid={setExpandedTxUid}
        expandedTxUid={expandedTxUid}
        onStatusChanged={onStatusChanged}
      />
    );
  }

  return render(<Wrapper />);
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    userEvent.click(element);
  });
}

async function openRouteChangeDialog(uid = pendingTx.uid): Promise<void> {
  await click(screen.getByText(uid));
  await click(await screen.findByRole('button', { name: 'Change route' }));
  await waitFor(() => {
    expect(screen.getByText('Route ändern')).toBeInTheDocument();
  });
}

function dialogConfirmButton(): HTMLElement {
  const buttons = screen.getAllByRole('button', { name: 'Change route' });
  return buttons[buttons.length - 1];
}

beforeEach(() => {
  mockRootRef.current = document.body;
  jest.clearAllMocks();
  mockGetTransactionByUid.mockResolvedValue({ uid: pendingTx.uid, state: 'Processing' } as unknown as Transaction);
  mockChangeBuyCryptoRoute.mockReset();
  mockStopTransaction.mockReset();
});

describe('TransactionsTable route change', () => {
  it('offers the change for a pending BuyCrypto with the active routes of the customer only', async () => {
    renderTable();

    await openRouteChangeDialog();

    expect(screen.getByRole('option', { name: '#701 · AAAA-BBBB-CCCC · BTC (Lightning)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '#702 · DDDD-EEEE-FFFF · BTC (Bitcoin)' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /#703/ })).not.toBeInTheDocument();
  });

  it('does not offer the change for a BuyCrypto in a payout batch', async () => {
    const batchedTx = { ...pendingTx, buyCryptoStatus: 'PendingLiquidity', buyCryptoHasBatch: true };
    renderTable({ rows: [batchedTx] });

    await click(screen.getByText(batchedTx.uid));
    await screen.findByRole('button', { name: 'Transaction PDF (DE)' });
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('does not offer the change for a BuyCrypto whose refund is released', async () => {
    const refundedTx = { ...pendingTx, amlCheck: 'Fail', buyCryptoHasChargeback: true };
    renderTable({ rows: [refundedTx] });

    await click(screen.getByText(refundedTx.uid));
    await screen.findByRole('button', { name: 'Transaction PDF (DE)' });
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('does not offer the change while the loaded detail already shows a refund and the list does not yet', async () => {
    mockGetTransactionByUid.mockResolvedValue({
      uid: pendingTx.uid,
      state: 'Failed',
      chargebackAmount: 88,
    } as unknown as Transaction);
    renderTable();

    await click(screen.getByText(pendingTx.uid));
    await screen.findByRole('button', { name: 'Transaction PDF (DE)' });
    expect(screen.queryByRole('button', { name: 'Chargeback' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('does not offer the change right after a refund, while the details and the list still reload', async () => {
    let resolveRefresh: (value: Transaction) => void = () => undefined;
    const onStatusChanged = jest.fn();
    mockGetTransactionByUid
      .mockResolvedValueOnce({ uid: pendingTx.uid, state: 'CheckPending' } as unknown as Transaction)
      .mockReturnValueOnce(
        new Promise<Transaction>((resolve) => {
          resolveRefresh = resolve;
        }),
      );
    renderTable({ rows: [{ ...pendingTx, amlCheck: 'Pending' }], onStatusChanged });

    await click(screen.getByText(pendingTx.uid));
    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Chargeback' }));
    await click(screen.getByRole('button', { name: 'Refund succeeds' }));

    // The refund is released; the list row (never reloaded here) still says it has none.
    expect(onStatusChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    // The reloaded detail still in the old state does not bring the change back either.
    await act(async () => {
      resolveRefresh({ uid: pendingTx.uid, state: 'CheckPending' } as unknown as Transaction);
    });
    expect(await screen.findByRole('button', { name: 'Transaction PDF (DE)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('does not offer the change for a stopped BuyCrypto, which the change would resume', async () => {
    const stoppedTx = { ...pendingTx, buyCryptoStatus: 'Stopped' };
    mockGetTransactionByUid.mockResolvedValue({ uid: stoppedTx.uid, state: 'Stopped' } as unknown as Transaction);
    renderTable({ rows: [stoppedTx] });

    await click(screen.getByText(stoppedTx.uid));
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('does not offer the change while the loaded detail already says stopped and the list does not yet', async () => {
    mockGetTransactionByUid.mockResolvedValue({ uid: pendingTx.uid, state: 'Stopped' } as unknown as Transaction);
    renderTable();

    await click(screen.getByText(pendingTx.uid));
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('does not offer the change while a stop of the row runs and its reloads are pending', async () => {
    let resolveStop: () => void = () => undefined;
    let resolveRefresh: (value: Transaction) => void = () => undefined;
    mockStopTransaction.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveStop = resolve;
      }),
    );
    mockGetTransactionByUid
      .mockResolvedValueOnce({ uid: pendingTx.uid, state: 'Processing' } as unknown as Transaction)
      .mockReturnValueOnce(
        new Promise<Transaction>((resolve) => {
          resolveRefresh = resolve;
        }),
      );
    renderTable({ onStatusChanged: jest.fn() });

    await click(screen.getByText(pendingTx.uid));
    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Stop' }));
    const stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);

    // The stop call runs: the row says Stopping... and offers no route change.
    expect(screen.getByRole('button', { name: 'Stopping...' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    // The stop succeeded, but the list and the detail still show the old status while they reload.
    await act(async () => {
      resolveStop();
    });
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    await act(async () => {
      resolveRefresh({ uid: pendingTx.uid, state: 'Stopped' } as unknown as Transaction);
    });
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('keeps the change hidden for a stopped row while its reload is pending, also after a second stop', async () => {
    const otherTx = { ...pendingTx, id: 502, uid: 'T-ROUTE-OTHER', buyCryptoId: 602 };
    let resolveRefreshA: (value: Transaction) => void = () => undefined;
    mockStopTransaction.mockResolvedValue(undefined);
    mockGetTransactionByUid
      .mockResolvedValueOnce({ uid: pendingTx.uid, state: 'Processing' } as unknown as Transaction)
      .mockReturnValueOnce(
        new Promise<Transaction>((resolve) => {
          resolveRefreshA = resolve;
        }),
      )
      .mockResolvedValueOnce({ uid: otherTx.uid, state: 'Processing' } as unknown as Transaction)
      .mockResolvedValueOnce({ uid: otherTx.uid, state: 'Stopped' } as unknown as Transaction);
    renderTable({ rows: [pendingTx, otherTx], onStatusChanged: jest.fn() });

    // Stop A: the stop succeeds, A's detail reload stays pending.
    await click(screen.getByText(pendingTx.uid));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    let stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    await waitFor(() => expect(mockStopTransaction).toHaveBeenCalledWith(pendingTx.id));

    // Stop B completely.
    await click(screen.getByText(otherTx.uid));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();

    // Back to A: its cached detail still says Processing, but its stop is not settled, so no route change.
    await click(screen.getByText(pendingTx.uid));
    expect(await screen.findByRole('button', { name: 'Transaction PDF (DE)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    await act(async () => {
      resolveRefreshA({ uid: pendingTx.uid, state: 'Stopped' } as unknown as Transaction);
    });
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('does not offer the change while the list already says stopped and the loaded detail does not yet', async () => {
    const stoppedTx = { ...pendingTx, buyCryptoStatus: 'Stopped' };
    renderTable({ rows: [stoppedTx] });

    await click(screen.getByText(stoppedTx.uid));
    expect(await screen.findByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('says that the customer mail is sent again for a transaction with an open AML check', async () => {
    renderTable({ rows: [{ ...pendingTx, amlCheck: 'Pending' }] });

    await openRouteChangeDialog();

    expect(screen.getByText(/die Änderung setzt das Mail-Versanddatum zurück/)).toBeInTheDocument();
  });

  it('says nothing about the customer mail for a transaction with a passed AML check', async () => {
    renderTable({ rows: [{ ...pendingTx, amlCheck: 'Pass' }] });

    await openRouteChangeDialog();

    expect(screen.queryByText(/Kunden-Mail/)).not.toBeInTheDocument();
  });

  it('does not lock a reopened dialog while the details of the previous change still reload', async () => {
    let resolveRefresh: (value: Transaction) => void = () => undefined;
    mockChangeBuyCryptoRoute.mockResolvedValue(undefined);
    mockGetTransactionByUid
      .mockResolvedValueOnce({ uid: pendingTx.uid, state: 'Processing' } as unknown as Transaction)
      .mockReturnValueOnce(
        new Promise<Transaction>((resolve) => {
          resolveRefresh = resolve;
        }),
      );
    renderTable({ onStatusChanged: jest.fn() });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    await waitFor(() => {
      expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();
    });
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);

    await click(screen.getByRole('button', { name: 'Change route' }));
    expect(await screen.findByText('Route ändern')).toBeInTheDocument();
    expect(screen.getByLabelText('Neue Kaufroute')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();

    await act(async () => {
      resolveRefresh({ uid: pendingTx.uid, state: 'Processing' } as unknown as Transaction);
    });
  });

  it.each(['Batched', 'ReadyForPayout', 'PayingOut', 'Complete'])(
    'does not offer the change once the BuyCrypto is %s',
    async (status) => {
      const tx = { ...pendingTx, buyCryptoStatus: status };
      renderTable({ rows: [tx] });

      await click(screen.getByText(tx.uid));
      await screen.findByRole('button', { name: 'Transaction PDF (DE)' });
      expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
    },
  );

  it('does not offer the change to a user who may not perform transaction actions', async () => {
    renderTable({ canPerformActions: false });

    await click(screen.getByText(pendingTx.uid));
    await screen.findByRole('button', { name: 'Transaction PDF (DE)' });
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it.each([
    [
      'answers',
      (older: { resolve: (v: Transaction) => void }) =>
        older.resolve({ uid: pendingTx.uid, state: 'Processing' } as unknown as Transaction),
    ],
    ['fails', (older: { reject: (e: unknown) => void }) => older.reject(new Error('Late reload failure'))],
  ] as const)('keeps the newer transaction detail when an older reload %s last', async (_label, settleOlder) => {
    const older: { resolve: (v: Transaction) => void; reject: (e: unknown) => void } = {
      resolve: () => undefined,
      reject: () => undefined,
    };
    mockChangeBuyCryptoRoute.mockResolvedValue(undefined);
    mockStopTransaction.mockResolvedValue(undefined);
    mockGetTransactionByUid
      .mockResolvedValueOnce({ uid: pendingTx.uid, state: 'Processing' } as unknown as Transaction)
      .mockReturnValueOnce(
        new Promise<Transaction>((resolve, reject) => {
          older.resolve = resolve;
          older.reject = reject;
        }),
      )
      .mockResolvedValueOnce({ uid: pendingTx.uid, state: 'Stopped' } as unknown as Transaction);
    renderTable({ onStatusChanged: jest.fn() });

    // The route change succeeds; its detail reload hangs.
    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    await waitFor(() => expect(screen.queryByText('Route ändern')).not.toBeInTheDocument());

    // A stop of the same row reloads the detail as Stopped.
    await click(screen.getByRole('button', { name: 'Stop' }));
    const stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();

    // The older reload settles last and changes nothing.
    await act(async () => {
      settleOlder(older as never);
    });
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.queryByText('Late reload failure')).not.toBeInTheDocument();
  });

  it('changes the route, closes the dialog, refreshes the list and the transaction details', async () => {
    const onStatusChanged = jest.fn();
    mockChangeBuyCryptoRoute.mockResolvedValue(undefined);
    renderTable({ onStatusChanged });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());

    await waitFor(() => {
      expect(mockChangeBuyCryptoRoute).toHaveBeenCalledWith(601, 702);
      expect(onStatusChanged).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();
  });

  it('works without a refresh callback', async () => {
    mockChangeBuyCryptoRoute.mockResolvedValue(undefined);
    renderTable();

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '701' } });
    await click(dialogConfirmButton());

    await waitFor(() => {
      expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();
    });
    expect(mockChangeBuyCryptoRoute).toHaveBeenCalledWith(601, 701);
  });

  it('shows the loading state while the change runs', async () => {
    let resolveChange: () => void = () => undefined;
    mockChangeBuyCryptoRoute.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveChange = resolve;
      }),
    );
    renderTable();

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());

    expect(screen.getByLabelText('Neue Kaufroute')).toBeDisabled();
    expect(dialogConfirmButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

    await act(async () => {
      resolveChange();
    });
    await waitFor(() => {
      expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();
    });
  });

  it('shows the API error in the open dialog and reloads the list and the transaction details', async () => {
    const onStatusChanged = jest.fn();
    mockChangeBuyCryptoRoute.mockRejectedValue(
      new Error('Cannot update route: payout already in progress or completed'),
    );
    renderTable({ onStatusChanged });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());

    expect(await screen.findByText('Cannot update route: payout already in progress or completed')).toBeInTheDocument();
    expect(screen.getByText('Route ändern')).toBeInTheDocument();
    expect(dialogConfirmButton()).toBeEnabled();
    expect(onStatusChanged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Cannot update route: payout already in progress or completed')).toBeInTheDocument();
  });

  it('clears an earlier error when the dialog is opened again', async () => {
    mockChangeBuyCryptoRoute.mockRejectedValue(new Error('Cannot update route: UserData mismatch'));
    renderTable();

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    expect(await screen.findByText('Cannot update route: UserData mismatch')).toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();
    });

    await click(screen.getByRole('button', { name: 'Change route' }));
    expect(await screen.findByText('Route ändern')).toBeInTheDocument();
    expect(screen.queryByText('Cannot update route: UserData mismatch')).not.toBeInTheDocument();
    expect(dialogConfirmButton()).toBeDisabled();
  });

  it('offers no route when the customer data carries no buy routes', async () => {
    function NoRoutes() {
      const [expandedTxUid, setExpandedTxUid] = useState<string | undefined>();
      return (
        <TransactionsTable
          transactions={[pendingTx]}
          bankTxs={[]}
          cryptoInputs={[]}
          bankDatas={[]}
          userData={{ id: 1 } as any}
          userDataId={1}
          onExpandBankTx={jest.fn()}
          onExpandCryptoInput={jest.fn()}
          onExpandBankData={jest.fn()}
          onExpandFiatOutput={jest.fn()}
          onExpandTxUid={setExpandedTxUid}
          expandedTxUid={expandedTxUid}
        />
      );
    }
    render(<NoRoutes />);

    await openRouteChangeDialog();
    expect(screen.getByText('Keine aktive Kaufroute vorhanden.')).toBeInTheDocument();
    expect(dialogConfirmButton()).toBeDisabled();
  });
});
