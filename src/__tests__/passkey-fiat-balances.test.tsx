import { fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyFiatBalances, {
  WALLET_FEATURE_DISABLED,
  fiatOrderPath,
  loadFiatBalances,
  type FiatBalances,
} from '../components/home/wallet/passkey-fiat-balances';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
    locale: 'en-US',
  }),
}));

const SYNCED_AT = '2026-12-08T08:00:00.000Z';

// GET /v1/wallet/fiat as wallet-api#98 answers it: notLinked and notSynced come with syncedAt null and no balances.
function balances(state: FiatBalances['state'] = 'ok'): FiatBalances {
  if (state === 'notLinked' || state === 'notSynced') return { state, syncedAt: null, balances: [] };
  return {
    state,
    syncedAt: SYNCED_AT,
    balances: [
      {
        currency: 'EUR',
        available: '1234.50',
        reserved: '100.00',
        pending: '20.25',
        total: '1334.50',
        state,
        syncedAt: SYNCED_AT,
      },
      {
        currency: 'CHF',
        available: '0.00',
        reserved: '0.00',
        pending: '0.00',
        total: '0.00',
        state,
        syncedAt: SYNCED_AT,
      },
    ],
  };
}

describe('PasskeyFiatBalances', () => {
  it('shows each currency with its available, reserved and pending amount, as wallet-api sends them', () => {
    render(<PasskeyFiatBalances balances={balances()} onAction={jest.fn()} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Cash balances' })).toBeVisible();
    const eur = screen.getByRole('listitem', { name: 'EUR' });
    expect(within(eur).getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 1,234.50');
    expect(within(eur).getByText('Reserved').nextSibling).toHaveTextContent('€ 100.00');
    expect(within(eur).getByText('Pending').nextSibling).toHaveTextContent('€ 20.25');
    expect(within(eur).getByText('Available').nextSibling).toHaveTextContent('€ 1,234.50');
    const chf = screen.getByRole('listitem', { name: 'CHF' });
    expect(within(chf).getByTestId('passkey-fiat-available-CHF')).toHaveTextContent('CHF 0.00');
    expect(screen.queryByTestId('passkey-fiat-state')).not.toBeInTheDocument();
  });

  it('hands each action with its currency to the desk', () => {
    const onAction = jest.fn();
    render(<PasskeyFiatBalances balances={balances()} onAction={onAction} />);

    fireEvent.click(screen.getByRole('button', { name: 'Deposit EUR' }));
    fireEvent.click(screen.getByRole('button', { name: 'Buy EUR' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sell CHF' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pay out CHF' }));

    expect(onAction.mock.calls).toEqual([
      ['deposit', 'EUR'],
      ['buy', 'EUR'],
      ['sell', 'CHF'],
      ['payout', 'CHF'],
    ]);
  });

  it('marks the action whose DFX sign-in runs and holds the others', () => {
    render(
      <PasskeyFiatBalances balances={balances()} pending={{ action: 'sell', currency: 'CHF' }} onAction={jest.fn()} />,
    );

    const opening = screen.getByRole('button', { name: 'Sell CHF' });
    expect(opening).toHaveTextContent('Opening…');
    expect(opening).toHaveAttribute('aria-busy', 'true');
    expect(opening).toBeDisabled();
    const other = screen.getByRole('button', { name: 'Sell EUR' });
    expect(other).toHaveTextContent('Sell');
    expect(other).not.toHaveAttribute('aria-busy');
    expect(other).toBeDisabled();
  });

  it('says in the section when the DFX sign-in failed', () => {
    const { rerender } = render(<PasskeyFiatBalances balances={balances()} dfxUnreachable onAction={jest.fn()} />);

    expect(screen.getByTestId('passkey-fiat-dfx')).toHaveTextContent('DFX could not be reached');
    expect(screen.getByTestId('passkey-fiat-dfx')).toHaveTextContent('Your wallet is fine. Try again in a moment.');
    expect(screen.getByRole('alert')).toBe(screen.getByTestId('passkey-fiat-dfx'));

    rerender(<PasskeyFiatBalances balances={balances()} onAction={jest.fn()} />);
    expect(screen.queryByTestId('passkey-fiat-dfx')).not.toBeInTheDocument();
  });

  it('disables the actions while the desk is busy', () => {
    render(<PasskeyFiatBalances balances={balances()} busy onAction={jest.fn()} />);

    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
  });

  it.each([
    ['stale', 'These balances may not be up to date.'],
    ['notLinked', 'Your DFX account is not linked to this wallet yet. An action below signs you in to DFX.'],
    ['notSynced', 'Your balances are being loaded.'],
  ] as const)('explains the state %s', (state, text) => {
    render(<PasskeyFiatBalances balances={balances(state)} onAction={jest.fn()} />);

    expect(screen.getByTestId('passkey-fiat-state')).toHaveTextContent(text);
  });

  it.each(['notLinked', 'notSynced'] as const)(
    'offers every action of EUR and CHF without amounts while the state is %s',
    (state) => {
      const onAction = jest.fn();
      render(<PasskeyFiatBalances balances={balances(state)} onAction={onAction} />);

      const rows = screen.getAllByRole('listitem');
      expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['EUR', 'CHF']);
      expect(screen.queryByTestId('passkey-fiat-available-EUR')).not.toBeInTheDocument();
      expect(screen.queryByText('Available')).not.toBeInTheDocument();
      expect(within(rows[1]).getAllByRole('button')).toHaveLength(4);

      fireEvent.click(screen.getByRole('button', { name: 'Deposit CHF' }));
      expect(onAction).toHaveBeenCalledWith('deposit', 'CHF');
    },
  );

  it('shows a loading line before wallet-api answers', () => {
    render(<PasskeyFiatBalances balances={undefined} onAction={jest.fn()} />);

    expect(screen.getByText('Loading balances…')).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows an alert when wallet-api did not answer with balances', () => {
    render(<PasskeyFiatBalances balances="failed" onAction={jest.fn()} />);

    expect(screen.getByRole('alert')).toHaveTextContent('Balances are not available right now.');
  });

  it('renders nothing while wallet-api has the balances switched off', () => {
    const view = render(<PasskeyFiatBalances balances="off" onAction={jest.fn()} />);

    expect(view.container).toBeEmptyDOMElement();
  });
});

describe('loadFiatBalances', () => {
  it('returns the answer of wallet-api', async () => {
    const answer = balances();

    await expect(loadFiatBalances({ getFiatBalances: () => Promise.resolve(answer) })).resolves.toBe(answer);
  });

  it('calls the client as its own method', async () => {
    const client = {
      answer: balances(),
      getFiatBalances(this: { answer: FiatBalances }) {
        return Promise.resolve(this.answer);
      },
    };

    await expect(loadFiatBalances(client)).resolves.toBe(client.answer);
  });

  it('reads the switched-off code as off', async () => {
    const off = Object.assign(new Error('WalletFeatureDisabled'), { statusCode: 403, code: WALLET_FEATURE_DISABLED });

    await expect(loadFiatBalances({ getFiatBalances: () => Promise.reject(off) })).resolves.toBe('off');
  });

  it.each([
    ['an empty list', []],
    ['null', null],
    ['an object without balances', { state: 'ok' }],
  ])('refuses %s as an answer', async (_name, answer) => {
    await expect(
      loadFiatBalances({ getFiatBalances: () => Promise.resolve(answer as unknown as FiatBalances) }),
    ).rejects.toThrow('wallet-api answered without balances');
  });

  it.each([
    ['another code', Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' })],
    ['no code', new Error('offline')],
    ['undefined', undefined],
  ])('passes on a failure with %s', async (_name, failure) => {
    await expect(loadFiatBalances({ getFiatBalances: () => Promise.reject(failure) })).rejects.toBe(failure);
  });
});

describe('fiatOrderPath', () => {
  it('names the action and the currency of the order page', () => {
    expect(fiatOrderPath('payout', 'CHF')).toBe('/fiat-balance?action=payout&currency=CHF');
  });
});
