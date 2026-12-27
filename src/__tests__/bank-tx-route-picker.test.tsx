// Unit tests for BankTxRoutePicker: the customer of the suggestion with its routes, the customer search, the route
// list with one, several or no routes, the manual fallback and answers that arrive after the customer changed.

const mockSearch = jest.fn();
const mockGetUserData = jest.fn();

jest.mock('@dfx.swiss/react-components', () => ({
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
  SpinnerSize: { SM: 'sm', LG: 'lg' },
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({ search: mockSearch, getUserData: mockGetUserData }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import {
  BankTxRoutePicker,
  nameMatchesSender,
  preselectedRoute,
  routeLabel,
  sortBySenderName,
} from 'src/components/compliance/bank-tx-route-picker';
import { BuyCandidateRoute, UnassignedBankTx } from 'src/hooks/bank-tx-assignment.hook';
import { UserSearchResult } from 'src/hooks/compliance.hook';

const USDC: BuyCandidateRoute = { id: 1013438, assetName: 'USDC', blockchain: 'Ethereum', bankUsage: 'AAAA-1111-BBBB' };
const USDT: BuyCandidateRoute = { id: 1018226, assetName: 'USDT', blockchain: 'Ethereum', bankUsage: 'CCCC-2222-DDDD' };
const ETH: BuyCandidateRoute = { id: 1019678, assetName: 'ETH', blockchain: 'Ethereum', bankUsage: 'EEEE-3333-FFFF' };

function entry(overrides: Partial<UnassignedBankTx> = {}): UnassignedBankTx {
  return {
    id: 42,
    accountServiceRef: 'ref-42',
    amount: 100,
    currency: 'CHF',
    type: 'Pending',
    name: 'Alice Example',
    buyCandidateRoutes: [],
    ...overrides,
  };
}

function candidate(id: number, name?: string, kycLevel?: number): UserSearchResult {
  return { id, name, kycLevel } as UserSearchResult;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// The picker as the form holds it: the form's route id, which the picker fills.
let lastValue = '';
function Host({ tx, disabled }: { tx: UnassignedBankTx; disabled?: boolean }): JSX.Element {
  const [value, setValue] = useState('');
  lastValue = value;
  return <BankTxRoutePicker entry={tx} value={value} onChange={setValue} disabled={disabled} />;
}

function routeSelect(): HTMLSelectElement {
  return screen.getByLabelText('Buy route') as HTMLSelectElement;
}

async function searchFor(key: string): Promise<void> {
  fireEvent.change(screen.getByLabelText('Search customer'), { target: { value: key } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await waitFor(() => expect(mockSearch).toHaveBeenCalledWith(key));
}

beforeEach(() => {
  jest.clearAllMocks();
  lastValue = '';
});

describe('route picker helpers', () => {
  it('labels a route with asset, blockchain and bank usage and leaves out what is missing', () => {
    expect(routeLabel(USDC)).toBe('USDC · Ethereum · AAAA-1111-BBBB');
    expect(routeLabel({ id: 1, bankUsage: 'AAAA-1111-BBBB' })).toBe('AAAA-1111-BBBB');
  });

  it.each([
    ['the same words in another order and case', 'Max Muster', 'MUSTER MAX', true],
    ['a company suffix and an accent', 'Zoë Müller', 'ZOE MULLER AG', true],
    ['a longer candidate name', 'Max Muster AG', 'MUSTER MAX', true],
    ['another person', 'Max Muster', 'Erika Muster', false],
    ['no candidate name', undefined, 'Max Muster', false],
    ['no sender name', 'Max Muster', undefined, false],
    ['only one-letter words', 'A B', 'A B', false],
  ])('matches the sender name for %s: %p', (_case, name, sender, expected) => {
    expect(nameMatchesSender(name as string | undefined, sender as string | undefined)).toBe(expected);
  });

  it('puts the candidates named like the sender first and keeps the search order within each group', () => {
    const list = [candidate(1, 'Erika Muster'), candidate(2, 'Max Muster'), candidate(3), candidate(4, 'muster max')];

    expect(sortBySenderName(list, 'MUSTER MAX').map((c) => c.id)).toEqual([2, 4, 1, 3]);
    expect(sortBySenderName(list).map((c) => c.id)).toEqual([1, 2, 3, 4]);
  });

  it('preselects the suggested route, else the only one, else none', () => {
    expect(preselectedRoute([USDC, USDT], USDT.id)).toBe(String(USDT.id));
    expect(preselectedRoute([USDC], 999)).toBe(String(USDC.id));
    expect(preselectedRoute([USDC, USDT], 999)).toBe('');
    expect(preselectedRoute([USDC, USDT])).toBe('');
    expect(preselectedRoute([])).toBe('');
  });
});

describe('BankTxRoutePicker with the suggested customer', () => {
  it('shows the suggested customer and lists its routes without choosing one of several (the case of 18.12.)', () => {
    render(<Host tx={entry({ buyCandidateUserDataId: 436596, buyCandidateRoutes: [USDC, USDT, ETH] })} />);

    expect(screen.getByTestId('route-picker-customer')).toHaveTextContent('#436596');
    const options = Array.from(routeSelect().options).map((o) => o.textContent);
    expect(options).toEqual([
      'Select a buy route',
      'USDC · Ethereum · AAAA-1111-BBBB',
      'USDT · Ethereum · CCCC-2222-DDDD',
      'ETH · Ethereum · EEEE-3333-FFFF',
    ]);
    expect(routeSelect().value).toBe('');
    expect(lastValue).toBe('');
    expect(mockSearch).not.toHaveBeenCalled();
    expect(mockGetUserData).not.toHaveBeenCalled();

    fireEvent.change(routeSelect(), { target: { value: String(USDT.id) } });
    expect(lastValue).toBe(String(USDT.id));
  });

  it('preselects the only route', () => {
    render(<Host tx={entry({ buyCandidateUserDataId: 55, buyCandidateRoutes: [USDC] })} />);

    expect(routeSelect().value).toBe(String(USDC.id));
    expect(lastValue).toBe(String(USDC.id));
  });

  it('preselects the suggested route among several', () => {
    render(
      <Host tx={entry({ buyCandidateId: ETH.id, buyCandidateUserDataId: 55, buyCandidateRoutes: [USDC, ETH] })} />,
    );

    expect(routeSelect().value).toBe(String(ETH.id));
  });

  it('says that a customer without an active route cannot be assigned and leaves the route empty', () => {
    render(<Host tx={entry({ buyCandidateUserDataId: 55, buyCandidateRoutes: [] })} />);

    expect(
      screen.getByText('This customer has no active buy route, so the credit cannot be assigned to a buy route.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Buy route')).not.toBeInTheDocument();
    expect(lastValue).toBe('');
  });

  it('lets staff change the customer, which clears the route and opens the search', () => {
    render(<Host tx={entry({ buyCandidateUserDataId: 55, buyCandidateRoutes: [USDC] })} />);
    expect(lastValue).toBe(String(USDC.id));

    fireEvent.click(screen.getByRole('button', { name: 'Change customer' }));

    expect(lastValue).toBe('');
    expect(screen.getByLabelText('Search customer')).toBeInTheDocument();
    expect(screen.getByText('Choose a customer first')).toBeInTheDocument();
  });

  it('disables its controls while the form saves', () => {
    render(<Host tx={entry({ buyCandidateUserDataId: 55, buyCandidateRoutes: [USDC, USDT] })} disabled />);

    expect(routeSelect()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Change customer' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enter the buy route ID manually' })).toBeDisabled();
  });
});

describe('BankTxRoutePicker with the customer search', () => {
  it('searches, shows the candidate named like the sender first with a hint, and loads the routes of the choice', async () => {
    mockSearch.mockResolvedValue({
      type: 'Name',
      userDatas: [candidate(7, 'Erika Example', 20), candidate(8, 'EXAMPLE ALICE', 30)],
      bankTx: [],
    });
    mockGetUserData.mockResolvedValue({
      buyRoutes: [
        { ...USDC, active: true },
        { ...USDT, active: false },
        { ...ETH, active: true },
      ],
    });
    render(<Host tx={entry()} />);

    expect(screen.getByText('Choose a customer first')).toBeInTheDocument();
    await searchFor('Example');

    const buttons = (await screen.findByRole('list', { name: 'Customers' })).querySelectorAll('button');
    expect(Array.from(buttons).map((b) => b.textContent)).toEqual([
      '#8 · EXAMPLE ALICE · KYC level 30Name matches sender',
      '#7 · Erika Example · KYC level 20',
    ]);

    fireEvent.click(buttons[0]);

    await waitFor(() => expect(routeSelect()).toBeInTheDocument());
    expect(mockGetUserData).toHaveBeenCalledWith(8);
    expect(screen.getByTestId('route-picker-customer')).toHaveTextContent('#8 · EXAMPLE ALICE · KYC level 30');
    // only the active routes, none preselected among two
    expect(Array.from(routeSelect().options).map((o) => o.value)).toEqual(['', String(USDC.id), String(ETH.id)]);
    expect(lastValue).toBe('');
  });

  it('searches with Enter, ignores an empty key and preselects the only route of the choice', async () => {
    mockSearch.mockResolvedValue({ type: 'UserDataId', userDatas: [candidate(9)], bankTx: [] });
    mockGetUserData.mockResolvedValue({ buyRoutes: [{ ...USDC, active: true }] });
    render(<Host tx={entry({ buyCandidateRoutes: [] })} />);

    const input = screen.getByLabelText('Search customer');
    expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockSearch).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '9' } });
    fireEvent.keyDown(input, { key: 'a' });
    expect(mockSearch).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: '#9' }));

    await waitFor(() => expect(lastValue).toBe(String(USDC.id)));
  });

  it('says when no customer is found', async () => {
    mockSearch.mockResolvedValue({ type: 'Name', userDatas: [], bankTx: [] });
    render(<Host tx={entry()} />);

    await searchFor('Nobody');

    expect(await screen.findByText('No customer found')).toBeInTheDocument();
  });

  it('treats a search answer without accounts as none found', async () => {
    mockSearch.mockResolvedValue({ type: 'TxId' });
    render(<Host tx={entry()} />);

    await searchFor('0xabc');

    expect(await screen.findByText('No customer found')).toBeInTheDocument();
  });

  it('shows a failed search and a failed route load', async () => {
    mockSearch.mockRejectedValueOnce(new Error('Search failed')).mockResolvedValueOnce({
      type: 'Name',
      userDatas: [candidate(7, 'Erika')],
      bankTx: [],
    });
    mockGetUserData.mockRejectedValue('detail down');
    render(<Host tx={entry()} />);

    await searchFor('Erika');
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Search failed');

    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(await screen.findByRole('button', { name: '#7 · Erika' }));

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('detail down'));
    expect(screen.queryByLabelText('Buy route')).not.toBeInTheDocument();
  });

  it('treats a customer detail without routes as a customer without an active route', async () => {
    mockSearch.mockResolvedValue({ type: 'Name', userDatas: [candidate(7)], bankTx: [] });
    mockGetUserData.mockResolvedValue({});
    render(<Host tx={entry()} />);

    await searchFor('7');
    fireEvent.click(await screen.findByRole('button', { name: '#7' }));

    expect(
      await screen.findByText(
        'This customer has no active buy route, so the credit cannot be assigned to a buy route.',
      ),
    ).toBeInTheDocument();
  });

  it('drops the routes of a customer that was changed while they loaded', async () => {
    const routes = deferred<{ buyRoutes: unknown[] }>();
    mockSearch.mockResolvedValue({ type: 'Name', userDatas: [candidate(7, 'Erika')], bankTx: [] });
    mockGetUserData.mockReturnValue(routes.promise);
    render(<Host tx={entry()} />);

    await searchFor('Erika');
    fireEvent.click(await screen.findByRole('button', { name: '#7 · Erika' }));
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change customer' }));
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();

    await act(async () => routes.resolve({ buyRoutes: [{ ...USDC, active: true }] }));

    expect(screen.queryByLabelText('Buy route')).not.toBeInTheDocument();
    expect(lastValue).toBe('');
  });

  it('drops an answer that arrives after the picker closed', async () => {
    const answer = deferred<{ type: string; userDatas: UserSearchResult[] }>();
    mockSearch.mockReturnValue(answer.promise);
    const { unmount } = render(<Host tx={entry()} />);

    await searchFor('Erika');
    unmount();

    await act(async () => answer.resolve({ type: 'Name', userDatas: [candidate(7)] }));
    expect(screen.queryByRole('list', { name: 'Customers' })).not.toBeInTheDocument();
  });

  it('drops a failure that arrives after the picker closed', async () => {
    let fail: (e: Error) => void = () => undefined;
    mockSearch.mockReturnValue(new Promise((_r, reject) => (fail = reject)));
    const { unmount } = render(<Host tx={entry()} />);

    await searchFor('Erika');
    unmount();

    await act(async () => fail(new Error('late')));
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });
});

describe('BankTxRoutePicker manual fallback', () => {
  it('takes a typed route id and returns to the list with its preselection', () => {
    render(<Host tx={entry({ buyCandidateUserDataId: 55, buyCandidateRoutes: [USDC] })} />);

    fireEvent.click(screen.getByRole('button', { name: 'Enter the buy route ID manually' }));
    expect(lastValue).toBe('');
    fireEvent.change(screen.getByLabelText('Buy route ID'), { target: { value: '1013438' } });
    expect(lastValue).toBe('1013438');

    fireEvent.click(screen.getByRole('button', { name: 'Choose the buy route from the list' }));
    expect(lastValue).toBe(String(USDC.id));
    expect(routeSelect().value).toBe(String(USDC.id));
  });

  it('keeps the typed id when a customer and its routes arrive meanwhile', async () => {
    mockSearch.mockResolvedValue({ type: 'Name', userDatas: [candidate(7, 'Erika')], bankTx: [] });
    mockGetUserData.mockResolvedValue({ buyRoutes: [{ ...USDC, active: true }] });
    render(<Host tx={entry()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Enter the buy route ID manually' }));
    fireEvent.change(screen.getByLabelText('Buy route ID'), { target: { value: '15' } });
    await searchFor('Erika');
    fireEvent.click(await screen.findByRole('button', { name: '#7 · Erika' }));

    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledWith(7));
    await waitFor(() => expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument());
    expect(lastValue).toBe('15');
    expect((screen.getByLabelText('Buy route ID') as HTMLInputElement).value).toBe('15');
  });

  it('keeps the typed id when staff change the suggested customer', () => {
    render(<Host tx={entry({ buyCandidateUserDataId: 55, buyCandidateRoutes: [USDC] })} />);

    fireEvent.click(screen.getByRole('button', { name: 'Enter the buy route ID manually' }));
    fireEvent.change(screen.getByLabelText('Buy route ID'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change customer' }));

    expect(lastValue).toBe('15');
  });

  it('can be used before a customer is chosen and returns to an empty choice', () => {
    render(<Host tx={entry()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Enter the buy route ID manually' }));
    fireEvent.change(screen.getByLabelText('Buy route ID'), { target: { value: '15' } });
    expect(lastValue).toBe('15');

    fireEvent.click(screen.getByRole('button', { name: 'Choose the buy route from the list' }));
    expect(lastValue).toBe('');
    expect(screen.getByText('Choose a customer first')).toBeInTheDocument();
  });
});
