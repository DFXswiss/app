// Wiring test: the "Change route" action of the compliance transactions tab. The API decides the change
// (buyCryptoRouteChangeAllowed, buyCryptoRouteChangeBuyIds, buyCryptoRouteChangeResetsMail of the dossier list);
// the tab renders that decision and waits for the reload after its own stop or refund.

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
import { useTransactionReloadMarks } from 'src/hooks/transaction-reload-marks.hook';
import type { BuyCryptoRouteChangeRefusal, BuyRouteInfo, TransactionInfo } from 'src/hooks/compliance.hook';

// The API allows the change and offers route 702; 701 is the current route, 703 is inactive.
const pendingTx: TransactionInfo = {
  id: 501,
  uid: 'T-ROUTE-PENDING',
  type: 'BuyCrypto',
  sourceType: 'BankTx',
  buyCryptoId: 601,
  buyCryptoBuyId: 701,
  buyCryptoRouteChangeAllowed: true,
  buyCryptoRouteChangeResetsMail: false,
  buyCryptoRouteChangeBuyIds: [702],
  isCompleted: false,
  created: '2026-08-01T10:00:00Z',
};

function refused(refusal: BuyCryptoRouteChangeRefusal, tx: TransactionInfo = pendingTx): TransactionInfo {
  return {
    ...tx,
    buyCryptoRouteChangeAllowed: false,
    buyCryptoRouteChangeRefusal: refusal,
    buyCryptoRouteChangeBuyIds: undefined,
  };
}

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

type SetRows = (rows: TransactionInfo[]) => void;

interface RenderOptions {
  rows?: TransactionInfo[];
  buyRoutes?: BuyRouteInfo[];
  canPerformActions?: boolean;
  /** The list reload of the screen; it may replace the rows, as the reloaded dossier does. */
  reload?: (setRows: SetRows) => void | Promise<boolean | void>;
}

function renderTable({
  rows: initialRows = [pendingTx],
  buyRoutes = routes,
  canPerformActions = true,
  reload,
}: RenderOptions = {}) {
  function Wrapper() {
    const [rows, setRows] = useState(initialRows);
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
        onStatusChanged={reload ? () => reload(setRows) : undefined}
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

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T = Transaction>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

function detail(state: string, extra: Record<string, unknown> = {}): Transaction {
  return { uid: pendingTx.uid, state, ...extra } as unknown as Transaction;
}

function dialogConfirmButton(): HTMLElement {
  const buttons = screen.getAllByRole('button', { name: 'Change route' });
  return buttons[buttons.length - 1];
}

async function confirmStopOfOpenRow(): Promise<void> {
  await click(screen.getByRole('button', { name: 'Stop' }));
  const stopButtons = screen.getAllByRole('button', { name: 'Stop' });
  await click(stopButtons[stopButtons.length - 1]);
}

beforeEach(() => {
  mockRootRef.current = document.body;
  jest.clearAllMocks();
  mockGetTransactionByUid.mockResolvedValue(detail('Processing'));
  mockChangeBuyCryptoRoute.mockReset();
  mockStopTransaction.mockReset();
});

describe('TransactionsTable route change after a failed list reload', () => {
  it('offers no change after a successful change whose list reload failed, until a later list is shown', async () => {
    mockChangeBuyCryptoRoute.mockResolvedValue(undefined);
    mockStopTransaction.mockResolvedValue(undefined);
    const reload = jest
      .fn<Promise<boolean>, [SetRows]>()
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(async (setRows) => {
        setRows([{ ...pendingTx }]);
        return true;
      });
    renderTable({ reload });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));
    await act(async () => undefined);

    // The list on the screen is older than the change: no change is offered from it.
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    // A later action reloads the list successfully: the row follows the shown list again.
    await confirmStopOfOpenRow();
    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('offers no change after a stop whose list reload failed', async () => {
    mockStopTransaction.mockResolvedValue(undefined);
    renderTable({ reload: () => Promise.resolve(false) });

    await click(screen.getByText(pendingTx.uid));
    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();

    await confirmStopOfOpenRow();
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled());

    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('does not mark a row stale when a newer list is shown before its own detail reload ends', async () => {
    const otherTx = { ...pendingTx, id: 502, uid: 'T-ROUTE-OTHER', buyCryptoId: 602 };
    const refreshA = deferred();
    mockStopTransaction.mockResolvedValue(undefined);
    mockGetTransactionByUid
      .mockResolvedValueOnce(detail('Processing'))
      .mockReturnValueOnce(refreshA.promise)
      .mockResolvedValueOnce({ uid: otherTx.uid, state: 'Stopped' } as unknown as Transaction)
      .mockResolvedValueOnce({ uid: otherTx.uid, state: 'Processing' } as unknown as Transaction);
    const reload = jest
      .fn<Promise<boolean>, [SetRows]>()
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(async (setRows) => {
        setRows([{ ...pendingTx }, { ...otherTx }]);
        return true;
      });
    renderTable({ rows: [pendingTx, otherTx], reload });

    // Stop A: its list reload fails at once, its detail reload stays pending.
    await click(screen.getByText(pendingTx.uid));
    await confirmStopOfOpenRow();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));

    // Resume B: its list reload shows a newer list.
    await click(screen.getByText(otherTx.uid));
    await click(await screen.findByRole('button', { name: 'Resume' }));
    const resumeButtons = screen.getAllByRole('button', { name: 'Resume' });
    await click(resumeButtons[resumeButtons.length - 1]);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));

    // A's detail reload ends last: the newer list stands, so A follows it.
    await click(screen.getByText(pendingTx.uid));
    await act(async () => {
      refreshA.resolve(detail('Processing'));
    });
    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();
  });

  it('keeps the dialog locked with the reload failure after a refusal whose list reload failed', async () => {
    mockChangeBuyCryptoRoute.mockRejectedValue(new Error('Cannot update route: route is not active'));
    renderTable({ reload: () => Promise.resolve(false) });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());

    expect(await screen.findByText('Cannot update route: route is not active')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Die Kundendaten konnten nicht neu geladen werden. Die Route kann erst nach einem erfolgreichen Neuladen wieder geändert werden.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Neue Kaufroute')).not.toBeInTheDocument();
    expect(dialogConfirmButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(mockChangeBuyCryptoRoute).toHaveBeenCalledTimes(1);
  });
});

// The screen keeps the reload marks and unmounts the table when another tab opens.
function renderSwitchableTable(reload: (setRows: SetRows) => Promise<boolean | void>) {
  function Screen() {
    const [rows, setRows] = useState<TransactionInfo[]>([pendingTx]);
    const [isTransactionsTab, setIsTransactionsTab] = useState(true);
    const [expandedTxUid, setExpandedTxUid] = useState<string | undefined>();
    const reloadMarks = useTransactionReloadMarks(rows);
    return (
      <>
        <button
          type="button"
          onClick={() => {
            setExpandedTxUid(undefined);
            setIsTransactionsTab((value) => !value);
          }}
        >
          switch tab
        </button>
        {isTransactionsTab && (
          <TransactionsTable
            transactions={rows}
            bankTxs={[]}
            cryptoInputs={[]}
            bankDatas={[]}
            buyRoutes={routes}
            userData={{ id: 1 } as any}
            userDataId={1}
            canPerformActions
            onExpandBankTx={jest.fn()}
            onExpandCryptoInput={jest.fn()}
            onExpandBankData={jest.fn()}
            onExpandFiatOutput={jest.fn()}
            onExpandTxUid={setExpandedTxUid}
            expandedTxUid={expandedTxUid}
            onStatusChanged={() => reload(setRows)}
            reloadMarks={reloadMarks}
          />
        )}
      </>
    );
  }

  return render(<Screen />);
}

async function switchTabAwayAndBack(): Promise<void> {
  await click(screen.getByRole('button', { name: 'switch tab' }));
  expect(screen.queryByText(pendingTx.uid)).not.toBeInTheDocument();
  await click(screen.getByRole('button', { name: 'switch tab' }));
  await click(screen.getByText(pendingTx.uid));
  expect(await screen.findByRole('button', { name: 'Transaction PDF (DE)' })).toBeInTheDocument();
}

describe('TransactionsTable route change across a tab switch', () => {
  it('offers no change after a tab switch when the list reload after a change failed', async () => {
    mockChangeBuyCryptoRoute.mockResolvedValue(undefined);
    renderSwitchableTable(() => Promise.resolve(false));

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));

    await switchTabAwayAndBack();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('offers no second change after a tab switch while the first one still runs', async () => {
    const change = deferred<void>();
    mockChangeBuyCryptoRoute.mockReturnValue(change.promise);
    renderSwitchableTable(() => Promise.resolve(true));

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    expect(mockChangeBuyCryptoRoute).toHaveBeenCalledTimes(1);

    await switchTabAwayAndBack();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    await act(async () => {
      change.resolve();
    });
    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();
  });

  it.each([
    {
      action: 'a stop',
      start: async () => {
        mockStopTransaction.mockResolvedValue(undefined);
        await click(screen.getByText(pendingTx.uid));
        await confirmStopOfOpenRow();
      },
    },
    {
      action: 'a route change',
      start: async () => {
        mockChangeBuyCryptoRoute.mockResolvedValue(undefined);
        await openRouteChangeDialog();
        fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
        await click(dialogConfirmButton());
      },
    },
    {
      action: 'a refund',
      start: async () => {
        mockGetTransactionByUid.mockResolvedValueOnce(detail('CheckPending'));
        await click(screen.getByText(pendingTx.uid));
        await click(await screen.findByRole('button', { name: 'Chargeback' }));
        await click(screen.getByRole('button', { name: 'Refund succeeds' }));
      },
    },
  ])('waits across a tab switch while the list reload after $action still runs', async ({ start }) => {
    const list = deferred<void>();
    renderSwitchableTable((setRows) =>
      list.promise.then(() => {
        setRows([{ ...pendingTx }]);
        return true;
      }),
    );

    await start();
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));

    await switchTabAwayAndBack();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    await act(async () => {
      list.resolve();
    });
    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();
  });
});

describe('TransactionsTable route change', () => {
  it('offers the change when the API allows it, with the current route and exactly the targets of the API', async () => {
    renderTable();

    await openRouteChangeDialog();

    expect(screen.getByText('Aktuelle Route: #701 · AAAA-BBBB-CCCC · BTC (Lightning)')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '#702 · DDDD-EEEE-FFFF · BTC (Bitcoin)' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /#701/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /#703/ })).not.toBeInTheDocument();
  });

  it.each<BuyCryptoRouteChangeRefusal>(['PayoutStarted', 'Stopped', 'Batched', 'RefundStarted'])(
    'does not offer the change when the API refuses it (%s)',
    async (refusal) => {
      renderTable({ rows: [refused(refusal)] });

      await click(screen.getByText(pendingTx.uid));
      await screen.findByRole('button', { name: 'Transaction PDF (DE)' });
      expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
    },
  );

  it('does not offer the change when the API sends no decision', async () => {
    renderTable({ rows: [{ ...pendingTx, buyCryptoRouteChangeAllowed: undefined }] });

    await click(screen.getByText(pendingTx.uid));
    await screen.findByRole('button', { name: 'Transaction PDF (DE)' });
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('takes the decision from the list, not from the loaded detail', async () => {
    mockGetTransactionByUid.mockResolvedValue(detail('Stopped', { chargebackAmount: 88 }));
    renderTable();

    await click(screen.getByText(pendingTx.uid));
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change route' })).toBeInTheDocument();
  });

  it('does not offer the change to a user who may not perform transaction actions', async () => {
    renderTable({ canPerformActions: false });

    await click(screen.getByText(pendingTx.uid));
    await screen.findByRole('button', { name: 'Transaction PDF (DE)' });
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('waits after a refund until the list and the details have reloaded, then follows the reloaded list', async () => {
    const refresh = deferred();
    const list = deferred<void>();
    const reload = jest.fn((setRows: SetRows) =>
      list.promise.then(() => setRows([refused('RefundStarted', { ...pendingTx, amlCheck: 'Pending' })])),
    );
    mockGetTransactionByUid.mockResolvedValueOnce(detail('CheckPending')).mockReturnValueOnce(refresh.promise);
    renderTable({ rows: [{ ...pendingTx, amlCheck: 'Pending' }], reload });

    await click(screen.getByText(pendingTx.uid));
    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Chargeback' }));
    await click(screen.getByRole('button', { name: 'Refund succeeds' }));

    // The refund is released; the list row still says the change is allowed until it reloads.
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    await act(async () => {
      refresh.resolve(detail('CheckPending'));
    });
    expect(await screen.findByRole('button', { name: 'Transaction PDF (DE)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    await act(async () => {
      list.resolve();
    });
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('offers the change again after a refund once the reloaded list still allows it', async () => {
    mockGetTransactionByUid.mockResolvedValueOnce(detail('CheckPending')).mockResolvedValueOnce(detail('Failed'));
    renderTable({ reload: jest.fn() });

    await click(screen.getByText(pendingTx.uid));
    await click(await screen.findByRole('button', { name: 'Chargeback' }));
    await click(screen.getByRole('button', { name: 'Refund succeeds' }));

    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();
  });

  it('waits while a stop of the row runs and until the list and the details have reloaded', async () => {
    const stop = deferred<void>();
    const refresh = deferred();
    const list = deferred<void>();
    mockStopTransaction.mockReturnValue(stop.promise);
    mockGetTransactionByUid.mockResolvedValueOnce(detail('Processing')).mockReturnValueOnce(refresh.promise);
    renderTable({ reload: (setRows) => list.promise.then(() => setRows([refused('Stopped')])) });

    await click(screen.getByText(pendingTx.uid));
    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();

    await confirmStopOfOpenRow();

    // The stop call runs: the row says Stopping... and offers no route change.
    expect(screen.getByRole('button', { name: 'Stopping...' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    // The stop succeeded, but the list and the detail still reload.
    await act(async () => {
      stop.resolve();
    });
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    await act(async () => {
      refresh.resolve(detail('Stopped'));
    });
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    // The reloaded list carries the API's refusal.
    await act(async () => {
      list.resolve();
    });
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('offers the change again after a refused stop once the reloaded list still allows it', async () => {
    mockStopTransaction.mockRejectedValue(new Error('Only a pending transaction can be stopped'));
    renderTable({ reload: jest.fn() });

    await click(screen.getByText(pendingTx.uid));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    const stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    expect(await screen.findByText('Only a pending transaction can be stopped')).toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();
  });

  it('keeps the change hidden for a row whose stop still reloads, also after a second row stopped', async () => {
    const otherTx = { ...pendingTx, id: 502, uid: 'T-ROUTE-OTHER', buyCryptoId: 602 };
    const refreshA = deferred();
    mockStopTransaction.mockResolvedValue(undefined);
    mockGetTransactionByUid
      .mockResolvedValueOnce(detail('Processing'))
      .mockReturnValueOnce(refreshA.promise)
      .mockResolvedValueOnce({ uid: otherTx.uid, state: 'Processing' } as unknown as Transaction)
      .mockResolvedValueOnce({ uid: otherTx.uid, state: 'Stopped' } as unknown as Transaction);
    renderTable({ rows: [pendingTx, otherTx], reload: jest.fn() });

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

    // Back to A: its list row still allows the change, but its stop has not reloaded yet.
    await click(screen.getByText(pendingTx.uid));
    expect(await screen.findByRole('button', { name: 'Transaction PDF (DE)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    // Reloaded, the screen shows what the list says.
    await act(async () => {
      refreshA.resolve(detail('Stopped'));
    });
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change route' })).toBeInTheDocument();
  });

  it('says that the customer mail may be sent again when the API says the change resets the mail', async () => {
    renderTable({ rows: [{ ...pendingTx, buyCryptoRouteChangeResetsMail: true }] });

    await openRouteChangeDialog();

    expect(screen.getByText(/die Kunden-Mail zu dieser Transaktion erneut versendet/)).toBeInTheDocument();
  });

  it('says nothing about the customer mail when the API says the change does not reset it', async () => {
    renderTable();

    await openRouteChangeDialog();

    expect(screen.queryByText(/Kunden-Mail/)).not.toBeInTheDocument();
  });

  it('says so when the API offers no other route', async () => {
    renderTable({ rows: [{ ...pendingTx, buyCryptoRouteChangeBuyIds: [] }] });

    await openRouteChangeDialog();
    expect(screen.getByText('Keine andere wählbare Kaufroute vorhanden.')).toBeInTheDocument();
    expect(dialogConfirmButton()).toBeDisabled();
  });

  it('offers no route and names no current route when the dossier carries no buy routes', async () => {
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
          canPerformActions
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
    expect(screen.getByText('Keine andere wählbare Kaufroute vorhanden.')).toBeInTheDocument();
    expect(screen.queryByText(/Aktuelle Route/)).not.toBeInTheDocument();
    expect(dialogConfirmButton()).toBeDisabled();
  });

  it('offers no new change after a successful one until the list and the details have reloaded', async () => {
    const refresh = deferred();
    const list = deferred<void>();
    mockChangeBuyCryptoRoute.mockResolvedValue(undefined);
    mockGetTransactionByUid.mockResolvedValueOnce(detail('Processing')).mockReturnValueOnce(refresh.promise);
    renderTable({
      reload: (setRows) =>
        list.promise.then(() => setRows([{ ...pendingTx, buyCryptoBuyId: 702, buyCryptoRouteChangeBuyIds: [701] }])),
    });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    await waitFor(() => {
      expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();
    });
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);

    // The list and the detail still show the old route: no change is offered.
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    await act(async () => {
      refresh.resolve(detail('Processing'));
    });
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();

    // Reloaded, the row offers the change from the new route.
    await act(async () => {
      list.resolve();
    });
    await click(await screen.findByRole('button', { name: 'Change route' }));
    expect(screen.getByText('Aktuelle Route: #702 · DDDD-EEEE-FFFF · BTC (Bitcoin)')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '#701 · AAAA-BBBB-CCCC · BTC (Lightning)' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /#702/ })).not.toBeInTheDocument();
  });

  it.each([
    ['answers', (older: Deferred<Transaction>) => older.resolve(detail('Processing'))],
    ['fails', (older: Deferred<Transaction>) => older.reject(new Error('Late reload failure'))],
  ] as const)('keeps the newer transaction detail when an older reload %s last', async (_label, settleOlder) => {
    const older = deferred();
    mockChangeBuyCryptoRoute.mockResolvedValue(undefined);
    mockStopTransaction.mockResolvedValue(undefined);
    mockGetTransactionByUid
      .mockResolvedValueOnce(detail('Processing'))
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce(detail('Stopped'));
    renderTable({ reload: jest.fn() });

    // The route change succeeds; its detail reload hangs.
    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    await waitFor(() => expect(screen.queryByText('Route ändern')).not.toBeInTheDocument());

    // A stop of the same row reloads the detail as Stopped.
    await confirmStopOfOpenRow();
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();

    // The older reload settles last and changes nothing.
    await act(async () => {
      settleOlder(older);
    });
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.queryByText('Late reload failure')).not.toBeInTheDocument();
  });

  it('changes the route, closes the dialog, refreshes the list and the transaction details', async () => {
    const reload = jest.fn();
    mockChangeBuyCryptoRoute.mockResolvedValue(undefined);
    renderTable({ reload });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());

    await waitFor(() => {
      expect(mockChangeBuyCryptoRoute).toHaveBeenCalledWith(601, 702);
      expect(reload).toHaveBeenCalledTimes(1);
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
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());

    await waitFor(() => {
      expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();
    });
    expect(mockChangeBuyCryptoRoute).toHaveBeenCalledWith(601, 702);
  });

  it('shows the loading state while the change runs', async () => {
    const change = deferred<void>();
    mockChangeBuyCryptoRoute.mockReturnValue(change.promise);
    renderTable();

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());

    expect(screen.getByLabelText('Neue Kaufroute')).toBeDisabled();
    expect(dialogConfirmButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

    await act(async () => {
      change.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();
    });
  });

  it('shows the API error in the open dialog and reloads the list and the transaction details', async () => {
    const reload = jest.fn();
    mockChangeBuyCryptoRoute.mockRejectedValue(new Error('Cannot update route: route is not active'));
    renderTable({ reload });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());

    expect(await screen.findByText('Cannot update route: route is not active')).toBeInTheDocument();
    expect(screen.getByText('Route ändern')).toBeInTheDocument();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);
    // The reloaded list still allows the change and still offers the chosen route, so the dialog offers it again.
    expect(screen.queryByText(/Die Route kann nicht mehr geändert werden/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Neue Kaufroute')).toHaveValue('702');
    expect(dialogConfirmButton()).toBeEnabled();
  });

  it('keeps the dialog locked after a refusal until the details have reloaded', async () => {
    const refresh = deferred();
    mockChangeBuyCryptoRoute.mockRejectedValue(new Error('Cannot update route: UserData mismatch'));
    mockGetTransactionByUid.mockResolvedValueOnce(detail('Processing')).mockReturnValueOnce(refresh.promise);
    renderTable({ reload: jest.fn() });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));

    expect(dialogConfirmButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.queryByText('Cannot update route: UserData mismatch')).not.toBeInTheDocument();

    await act(async () => {
      refresh.resolve(detail('Processing'));
    });
    expect(await screen.findByText('Cannot update route: UserData mismatch')).toBeInTheDocument();
    expect(dialogConfirmButton()).toBeEnabled();
  });

  it('no longer offers the change in the open dialog when the reloaded list refuses it, and names the reason', async () => {
    mockChangeBuyCryptoRoute.mockRejectedValue(
      new Error('Cannot update route: transaction is stopped, resume it first'),
    );
    mockGetTransactionByUid.mockResolvedValueOnce(detail('Processing')).mockResolvedValueOnce(detail('Stopped'));
    renderTable({ reload: (setRows) => setRows([refused('Stopped')]) });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());

    expect(await screen.findByText('Cannot update route: transaction is stopped, resume it first')).toBeInTheDocument();
    expect(
      screen.getByText('Die Route kann nicht mehr geändert werden: die Transaktion ist gestoppt, zuerst fortsetzen.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Neue Kaufroute')).not.toBeInTheDocument();
    expect(dialogConfirmButton()).toBeDisabled();
    expect(mockChangeBuyCryptoRoute).toHaveBeenCalledTimes(1);

    await click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change route' })).not.toBeInTheDocument();
  });

  it('keeps offering the change after a refusal when only the details fail to reload', async () => {
    mockChangeBuyCryptoRoute.mockRejectedValue(new Error('Cannot update route: UserData mismatch'));
    mockGetTransactionByUid
      .mockResolvedValueOnce(detail('Processing'))
      .mockRejectedValueOnce(new Error('Details failed'));
    renderTable({ reload: jest.fn() });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());

    expect(await screen.findByText('Cannot update route: UserData mismatch')).toBeInTheDocument();
    expect(screen.queryByText(/Die Route kann nicht mehr geändert werden/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Neue Kaufroute')).toBeEnabled();
  });

  it('keeps the dialog locked after a refusal until the list has reloaded too, then no longer offers a paid-out change', async () => {
    const list = deferred<void>();
    mockChangeBuyCryptoRoute.mockRejectedValue(
      new Error('Cannot update route: payout already in progress or completed'),
    );
    renderTable({ reload: (setRows) => list.promise.then(() => setRows([refused('PayoutStarted')])) });

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    // The detail has reloaded, the list has not answered yet.
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));
    await act(async () => undefined);

    expect(dialogConfirmButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.queryByText('Cannot update route: payout already in progress or completed')).not.toBeInTheDocument();

    await act(async () => {
      list.resolve();
    });

    expect(await screen.findByText('Cannot update route: payout already in progress or completed')).toBeInTheDocument();
    expect(
      screen.getByText('Die Route kann nicht mehr geändert werden: die Auszahlung läuft oder ist abgeschlossen.'),
    ).toBeInTheDocument();
    expect(dialogConfirmButton()).toBeDisabled();
    expect(mockChangeBuyCryptoRoute).toHaveBeenCalledTimes(1);
  });

  it('takes the mail note and the targets of the open dialog from the reloaded list', async () => {
    mockChangeBuyCryptoRoute.mockRejectedValue(new Error('Cannot update route: route is not active'));
    renderTable({
      rows: [{ ...pendingTx, buyCryptoRouteChangeResetsMail: true }],
      reload: (setRows) => setRows([{ ...pendingTx, buyCryptoRouteChangeBuyIds: [] }]),
    });

    await openRouteChangeDialog();
    expect(screen.getByText(/die Kunden-Mail zu dieser Transaktion erneut versendet/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());

    expect(await screen.findByText('Cannot update route: route is not active')).toBeInTheDocument();
    expect(screen.queryByText(/Kunden-Mail/)).not.toBeInTheDocument();
    expect(screen.getByText('Keine andere wählbare Kaufroute vorhanden.')).toBeInTheDocument();
    expect(dialogConfirmButton()).toBeDisabled();
  });

  it.each([
    { name: 'answer', settle: (d: Deferred<Transaction>) => d.resolve(detail('Stopped')) },
    { name: 'failure', settle: (d: Deferred<Transaction>) => d.reject(new Error('Older reload failed')) },
  ])('drops the $name of an older detail reload that arrives after a newer one', async ({ settle }) => {
    const older = deferred();
    mockChangeBuyCryptoRoute.mockResolvedValue(undefined);
    mockGetTransactionByUid
      .mockResolvedValueOnce(detail('Stopped'))
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce(detail('Processing'));
    renderTable({ reload: jest.fn() });

    // A resume succeeds; its detail reload stays pending.
    await click(screen.getByText(pendingTx.uid));
    await click(await screen.findByRole('button', { name: 'Resume' }));
    const resumeButtons = screen.getAllByRole('button', { name: 'Resume' });
    await click(resumeButtons[resumeButtons.length - 1]);
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2));

    // A route change succeeds; its detail reload answers at once.
    await click(screen.getByRole('button', { name: 'Change route' }));
    fireEvent.change(await screen.findByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(3));
    expect(await screen.findByRole('button', { name: 'Change route' })).toBeInTheDocument();

    await act(async () => {
      settle(older);
    });

    expect(screen.queryByText('Older reload failed')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Resum/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change route' })).toBeInTheDocument();
  });

  it('does not bring the dialog back when its transaction leaves the list and returns', async () => {
    const otherTx = { ...pendingTx, id: 502, uid: 'T-ROUTE-OTHER', buyCryptoId: 602 };
    let setRows: SetRows = () => undefined;
    mockStopTransaction.mockResolvedValue(undefined);
    renderTable({
      rows: [pendingTx, otherTx],
      reload: (set) => {
        setRows = set;
      },
    });

    // Any action hands the test the list setter of the screen.
    await click(screen.getByText(otherTx.uid));
    await click(await screen.findByRole('button', { name: 'Stop' }));
    const stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    await click(stopButtons[stopButtons.length - 1]);
    await waitFor(() => expect(screen.queryByText('Transaktion stoppen')).not.toBeInTheDocument());

    await openRouteChangeDialog();
    act(() => setRows([otherTx]));
    expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();

    act(() => setRows([pendingTx, otherTx]));
    expect(screen.getByText(pendingTx.uid)).toBeInTheDocument();
    expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();
  });

  it.each([
    {
      outcome: 'succeeds',
      settle: (change: Deferred<void>) => change.resolve(),
    },
    {
      outcome: 'is refused',
      settle: (change: Deferred<void>) => change.reject(new Error('Cannot update route: UserData mismatch')),
    },
  ])(
    'leaves the dialog of another transaction alone when a change whose transaction left the list $outcome',
    async ({ settle }) => {
      const otherTx = { ...pendingTx, id: 502, uid: 'T-ROUTE-OTHER', buyCryptoId: 602 };
      const change = deferred<void>();
      let setRows: SetRows = () => undefined;
      mockStopTransaction.mockResolvedValue(undefined);
      mockChangeBuyCryptoRoute.mockReturnValue(change.promise);
      renderTable({
        rows: [pendingTx, otherTx],
        reload: (set) => {
          setRows = set;
        },
      });

      // Any action hands the test the list setter of the screen.
      await click(screen.getByText(otherTx.uid));
      await confirmStopOfOpenRow();
      await waitFor(() => expect(screen.queryByText('Transaktion stoppen')).not.toBeInTheDocument());

      // The change of the first transaction runs while a newer list no longer holds it: its dialog closes.
      await openRouteChangeDialog();
      fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
      await click(dialogConfirmButton());
      act(() => setRows([otherTx]));
      expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();

      // The dialog of the other transaction is not locked by that change.
      await openRouteChangeDialog(otherTx.uid);
      expect(screen.getByText(/Neue Kaufroute für BuyCrypto 602 wählen/)).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
      expect(dialogConfirmButton()).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();

      // The end of that change neither closes it nor puts its error there.
      await act(async () => {
        settle(change);
      });
      expect(screen.getByText(/Neue Kaufroute für BuyCrypto 602 wählen/)).toBeInTheDocument();
      expect(screen.getByLabelText('Neue Kaufroute')).toHaveValue('702');
      expect(dialogConfirmButton()).toBeEnabled();
      expect(screen.queryByText('Cannot update route: UserData mismatch')).not.toBeInTheDocument();
    },
  );

  it('keeps the dialog of another transaction locked while its own change runs, also when an earlier one ends', async () => {
    const otherTx = { ...pendingTx, id: 502, uid: 'T-ROUTE-OTHER', buyCryptoId: 602 };
    const first = deferred<void>();
    const second = deferred<void>();
    let setRows: SetRows = () => undefined;
    mockStopTransaction.mockResolvedValue(undefined);
    mockChangeBuyCryptoRoute.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderTable({
      rows: [pendingTx, otherTx],
      reload: (set) => {
        setRows = set;
      },
    });

    await click(screen.getByText(otherTx.uid));
    await confirmStopOfOpenRow();
    await waitFor(() => expect(screen.queryByText('Transaktion stoppen')).not.toBeInTheDocument());

    await openRouteChangeDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    act(() => setRows([otherTx]));

    await openRouteChangeDialog(otherTx.uid);
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '702' } });
    await click(dialogConfirmButton());
    expect(mockChangeBuyCryptoRoute).toHaveBeenLastCalledWith(602, 702);

    await act(async () => {
      first.resolve();
    });
    expect(screen.getByText(/Neue Kaufroute für BuyCrypto 602 wählen/)).toBeInTheDocument();
    expect(dialogConfirmButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

    await act(async () => {
      second.resolve();
    });
    expect(screen.queryByText('Route ändern')).not.toBeInTheDocument();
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
});
