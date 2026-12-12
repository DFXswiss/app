jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => `«${text}»` }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import PasskeyOutgoing, { OUTGOING_HEADING, shownOutgoing } from '../components/home/wallet/passkey-outgoing';

// A payment wallet-api received, as its account answer lists it.
function payment(txid: string, status: 'queued' | 'broadcast' | 'confirmed' | 'rejected' | 'failed') {
  return {
    txid,
    prepareId: status === 'failed' ? null : `prep-${txid}`,
    status,
    amount: 5000,
    fee: 141,
    destination: `bcrt1q${'d'.repeat(38)}`,
    createdAt: '2026-12-08T00:00:00.000Z',
    broadcastAt: null,
    confirmedAt: null,
    blockHeight: null,
    attempts: 0,
    reason: null,
  };
}

describe('PasskeyOutgoing', () => {
  it('lists what wallet-api still sends or could not send, and leaves confirmed payments to the history', () => {
    const queued = payment('q', 'queued');
    expect(
      shownOutgoing(queued, [
        queued,
        payment('b', 'broadcast'),
        payment('c', 'confirmed'),
        payment('r', 'rejected'),
      ]).map((row) => row.txid),
    ).toEqual(['q', 'b', 'r']);
    // The unresolved payment is shown also when the answer has no outgoing list with it.
    expect(shownOutgoing(queued, []).map((row) => row.txid)).toEqual(['q']);
    expect(shownOutgoing(undefined, [payment('c', 'confirmed')])).toEqual([]);
  });

  it("shows each payment with wallet-api's status, its destination and amount, and opens its page", () => {
    const onOpen = jest.fn();
    render(
      <PasskeyOutgoing
        unresolved={payment('q', 'queued')}
        outgoing={[payment('b', 'broadcast'), payment('f', 'failed')]}
        onOpen={onOpen}
      />,
    );
    expect(screen.getByRole('heading', { name: `«${OUTGOING_HEADING}»` })).toBeInTheDocument();
    const rows = screen.getAllByRole('button');
    expect(rows.map((row) => row.querySelector('b')?.textContent)).toEqual([
      '«Being sent»',
      '«Sent, waiting for confirmation»',
      '«Could not be sent»',
    ]);
    expect(rows[0]).toHaveTextContent('-0.00005 BTC');
    expect(rows[0]).toHaveTextContent('bcrt1qdddd…dddddddd');
    fireEvent.click(rows[1]);
    expect(onOpen).toHaveBeenCalledWith('b');
  });

  it('opens a payment by the page id the caller names and shows one without a page id without a link', () => {
    const onOpen = jest.fn();
    const historyId = `h-${'B'.repeat(22)}`;
    render(
      <PasskeyOutgoing
        unresolved={payment('q', 'queued')}
        outgoing={[{ ...payment('b', 'broadcast'), historyId } as ReturnType<typeof payment>]}
        pageId={(row) => (row as { historyId?: string }).historyId}
        onOpen={onOpen}
      />,
    );
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    // The queued payment has no history id: its row is no button and opens nothing.
    expect(rows[0]).toHaveTextContent('«Being sent»');
    expect(rows[0].querySelector('button')).toBeNull();
    expect(rows[0].firstElementChild?.tagName).toBe('DIV');
    fireEvent.click(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith(historyId);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('renders nothing while wallet-api sends nothing', () => {
    const { container } = render(<PasskeyOutgoing outgoing={[payment('c', 'confirmed')]} onOpen={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
