// Wiring test: the transactions tab hands a transaction's amlHolds to the real detail rows, which link a
// Scorechain high-risk comment to the customer's screenings.

const mockGetTransactionByUid = jest.fn();
const mockNavigate = jest.fn();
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
    stopTransaction: jest.fn(),
    resumeTransaction: jest.fn(),
  }),
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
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
  ChargebackModal: () => null,
}));

jest.mock('src/components/compliance/recall-modal', () => ({
  RecallModal: () => null,
}));

jest.mock('src/components/compliance/recall-details-modal', () => ({
  RecallDetailsModal: () => null,
}));

import type { Transaction } from '@dfx.swiss/react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { TransactionsTable } from 'src/components/compliance/transactions-tab';
import type { TransactionInfo } from 'src/hooks/compliance.hook';

const USER_DATA_ID = 322190;

const tx = {
  id: 336963,
  uid: 'T2AC46F80SCORE001',
  buyCryptoId: 136855,
  type: 'BuyCrypto',
  sourceType: 'Bank',
  amlCheck: 'Pending',
  amlReason: 'ManualCheck',
  comment: 'ScorechainHighRisk',
  isCompleted: false,
  created: '2026-09-28T07:32:35Z',
} as unknown as TransactionInfo;

function renderTable(row: TransactionInfo): void {
  function Wrapper() {
    const [expandedTxUid, setExpandedTxUid] = useState<string | undefined>();
    return (
      <TransactionsTable
        transactions={[row]}
        bankTxs={[]}
        cryptoInputs={[]}
        bankDatas={[]}
        userData={{ id: USER_DATA_ID } as any}
        userDataId={USER_DATA_ID}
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

  render(<Wrapper />);
}

async function expand(uid: string): Promise<void> {
  await act(async () => {
    userEvent.click(screen.getByText(uid));
  });
}

beforeEach(() => {
  mockRootRef.current = document.body;
  jest.clearAllMocks();
  mockGetTransactionByUid.mockResolvedValue({
    uid: tx.uid,
    type: 'Buy',
    state: 'CheckPending',
  } as unknown as Transaction);
});

describe('TransactionsTable Scorechain link in the transaction detail', () => {
  it('links the comment to the screening when the transaction reports the ScorechainHighRisk hold', async () => {
    renderTable({ ...tx, amlHolds: ['ScorechainHighRisk'] });

    await expand(tx.uid);
    const link = await screen.findByRole('button', { name: 'ScorechainHighRisk' });
    await act(async () => {
      userEvent.click(link);
    });

    expect(mockNavigate).toHaveBeenCalledWith(
      { pathname: `/compliance/scorechain/user/${USER_DATA_ID}`, search: '?highlight=buyCrypto:136855' },
      { clearParams: ['status', 'search'] },
    );
  });

  it('shows the comment as plain text when the transaction carries no hold list', async () => {
    renderTable(tx);

    await expand(tx.uid);
    expect(await screen.findByText('ScorechainHighRisk')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ScorechainHighRisk' })).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
