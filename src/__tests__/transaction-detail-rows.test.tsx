const mockNavigate = jest.fn();

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import type { Transaction } from '@dfx.swiss/react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { TransactionAmlHold } from 'src/hooks/compliance.hook';
import { TransactionDetailRows } from 'src/util/compliance-helpers';

const tx = { id: 1, type: 'Buy' } as unknown as Transaction;
const scorechainLink = { userDataId: 322190, buyCryptoId: 130504 };

function renderRows(comment: string, amlHolds?: TransactionAmlHold[], link = scorechainLink): void {
  render(
    <table>
      <tbody>
        <tr>
          <td>
            <TransactionDetailRows tx={tx} comment={comment} amlHolds={amlHolds} scorechainLink={link} />
          </td>
        </tr>
      </tbody>
    </table>,
  );
}

describe('TransactionDetailRows Scorechain link', () => {
  beforeEach(() => mockNavigate.mockReset());

  it('links the comment to the screening when the API reports the ScorechainHighRisk hold', () => {
    renderRows('KycLevelTooLow;ScorechainHighRisk', ['ScorechainHighRisk']);

    fireEvent.click(screen.getByRole('button', { name: 'KycLevelTooLow;ScorechainHighRisk' }));

    expect(mockNavigate).toHaveBeenCalledWith(
      { pathname: '/compliance/scorechain/user/322190', search: '?highlight=buyCrypto:130504' },
      { clearParams: ['status', 'search'] },
    );
  });

  it('links without a highlight when the transaction has no related id', () => {
    renderRows('ScorechainHighRisk', ['ScorechainHighRisk'], { userDataId: 322190 } as typeof scorechainLink);

    fireEvent.click(screen.getByRole('button', { name: 'ScorechainHighRisk' }));

    expect(mockNavigate).toHaveBeenCalledWith(
      { pathname: '/compliance/scorechain/user/322190', search: '' },
      { clearParams: ['status', 'search'] },
    );
  });

  it.each<[string, TransactionAmlHold[] | undefined]>([
    ['without the hold list', undefined],
    ['with an empty hold list', []],
    ['with only the unavailable hold', ['ScorechainUnavailable']],
  ])('renders the comment as plain text %s, whatever the comment says', (_case, amlHolds) => {
    renderRows('ScorechainHighRisk', amlHolds);

    expect(screen.getByText('ScorechainHighRisk')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('renders the comment as plain text without a Scorechain link target', () => {
    render(
      <table>
        <tbody>
          <tr>
            <td>
              <TransactionDetailRows tx={tx} comment="ScorechainHighRisk" amlHolds={['ScorechainHighRisk']} />
            </td>
          </tr>
        </tbody>
      </table>,
    );

    expect(screen.getByText('ScorechainHighRisk')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
