// Unit tests of the debug query page (src/screens/support-debug.screen.tsx) and its API hook
// (src/hooks/debug-query.hook.ts). The page's function against the real API is tested in
// e2e-stack/specs/support-debug.spec.ts; these tests pin every branch of the two files.

import { PropsWithChildren } from 'react';

const mockGuard = jest.fn();
const mockLayout = jest.fn();
const mockCall = jest.fn();

jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: ({ children }: PropsWithChildren) => <div>{children}</div>,
  StyledButton: ({ label, onClick, isLoading }: { label: string; onClick: () => void; isLoading?: boolean }) => (
    <button onClick={onClick} disabled={isLoading} data-loading={isLoading ? 'true' : 'false'}>
      {label}
    </button>
  ),
  StyledButtonWidth: { MIN: 'min' },
}));

jest.mock('src/hooks/guard.hook', () => ({
  useDebugQueryGuard: () => mockGuard(),
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockLayout(options),
}));

jest.mock('src/hooks/guarded-api.hook', () => ({
  useGuardedApi: () => ({ call: mockCall }),
}));

import { ApiException } from '@dfx.swiss/core';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import * as debugQueryHook from 'src/hooks/debug-query.hook';
import SupportDebugScreen, { cellText, errorText, EXAMPLE_QUERY } from 'src/screens/support-debug.screen';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function query(): HTMLTextAreaElement {
  return screen.getByLabelText('Query (JSON)') as HTMLTextAreaElement;
}

function runButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Run' });
}

describe('useDebugQuery', () => {
  beforeEach(() => mockCall.mockReset());

  it('posts exactly the given query to support/debug and returns the answer', async () => {
    const answer = { keys: ['id'], rows: [[1]] };
    mockCall.mockResolvedValue(answer);
    const body = { table: 'asset', select: [{ kind: 'column', column: 'id' }], limit: 1 };

    const { result } = renderHook(() => debugQueryHook.useDebugQuery());

    await expect(result.current.runQuery(body)).resolves.toBe(answer);
    expect(mockCall).toHaveBeenCalledWith({ url: 'support/debug', method: 'POST', data: body });
    expect(mockCall.mock.calls[0][0].data).toBe(body);
  });

  it('keeps the same functions across renders while the API call stays the same', () => {
    const { result, rerender } = renderHook(() => debugQueryHook.useDebugQuery());
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });
});

// What useApi of @dfx.swiss/react throws for an error answer: new ApiException(body.statusCode, body.message, ...). A 400
// of the API's validation carries a list in body.message, which the package hands to Error as it is.
function apiException(statusCode: number, message: string | string[]): ApiException {
  return new ApiException(statusCode, message as string);
}

describe('errorText', () => {
  it('shows the checks of a refused query as the package hands them on, joined by commas', () => {
    expect(errorText(apiException(400, ['limit must not be less than 1', 'table must be a string']))).toBe(
      'limit must not be less than 1,table must be a string',
    );
  });

  it('returns the message of the API', () => {
    expect(errorText(apiException(403, 'Endpoint disabled'))).toBe('Endpoint disabled');
  });

  it.each([
    ['an empty message', apiException(500, '')],
    ['a message that is no text', { message: 403 }],
    ['an error without a message', {}],
    ['no error object', undefined],
  ])('falls back to a fixed text for %s', (_name, error) => {
    expect(errorText(error)).toBe('The query failed.');
  });
});

describe('cellText', () => {
  it.each([
    ['a text as it is', 'Bitcoin/BTC', 'Bitcoin/BTC'],
    ['a number', 42, '42'],
    ['a boolean', true, 'true'],
    ['null', null, 'null'],
    ['an object as JSON', { a: 1 }, '{"a":1}'],
    ['a missing value as empty', undefined, ''],
  ])('shows %s', (_name, value, text) => {
    expect(cellText(value)).toBe(text);
  });
});

describe('SupportDebugScreen', () => {
  // the page runs the real useDebugQuery; the query reaches the mocked API call as its body
  const mockRunQuery = {
    mockReturnValue: (value: unknown) => mockCall.mockReturnValue(value),
    mockRejectedValue: (value: unknown) => mockCall.mockRejectedValue(value),
    mockResolvedValueOnce: (value: unknown) => mockCall.mockResolvedValueOnce(value),
  };
  const sentBodies = (): unknown[] => mockCall.mock.calls.map(([config]) => config.data);

  beforeEach(() => {
    mockCall.mockReset();
    mockGuard.mockReset();
    mockLayout.mockReset();
  });

  it('applies the guard and the layout and shows the example query', () => {
    render(<SupportDebugScreen />);

    expect(mockGuard).toHaveBeenCalled();
    expect(mockLayout).toHaveBeenCalledWith({ title: 'Debug Query', backButton: true, noMaxWidth: true });
    expect(query().value).toBe(EXAMPLE_QUERY);
    expect(JSON.parse(EXAMPLE_QUERY)).toEqual({
      table: 'asset',
      select: [
        { kind: 'column', column: 'id' },
        { kind: 'column', column: 'uniqueName' },
      ],
      orderBy: [{ column: 'id', direction: 'ASC' }],
      limit: 5,
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('refuses a text that is not JSON and sends nothing', async () => {
    render(<SupportDebugScreen />);

    fireEvent.change(query(), { target: { value: '{ "table": ' } });
    await act(async () => fireEvent.click(runButton()));

    expect(screen.getByRole('alert')).toHaveTextContent('The query is not valid JSON.');
    expect(mockCall).not.toHaveBeenCalled();
  });

  it('sends exactly the parsed object, waits for the answer and shows the rows', async () => {
    const answer = deferred<debugQueryHook.DebugQueryResult>();
    mockRunQuery.mockReturnValue(answer.promise);
    render(<SupportDebugScreen />);
    const text = '{"table":"asset","select":[{"kind":"column","column":"id"}],"limit":2}';

    fireEvent.change(query(), { target: { value: text } });
    fireEvent.click(runButton());

    expect(sentBodies()).toEqual([JSON.parse(text)]);
    expect(mockCall).toHaveBeenCalledWith(expect.objectContaining({ url: 'support/debug', method: 'POST' }));
    expect(runButton()).toHaveAttribute('data-loading', 'true');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    await act(async () =>
      answer.resolve({
        keys: ['id', 'uniqueName', 'meta'],
        rows: [
          [1, 'Bitcoin/BTC', null],
          [2, 'Ethereum/ETH', { a: 1 }],
        ],
      }),
    );

    expect(runButton()).toHaveAttribute('data-loading', 'false');
    const table = screen.getByRole('table', { name: 'Result' });
    expect(Array.from(table.querySelectorAll('th')).map((th) => th.textContent)).toEqual(['id', 'uniqueName', 'meta']);
    const rows = Array.from(table.querySelectorAll('tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => td.textContent),
    );
    expect(rows).toEqual([
      ['1', 'Bitcoin/BTC', 'null'],
      ['2', 'Ethereum/ETH', '{"a":1}'],
    ]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the message of a refused query and no table', async () => {
    const answer = deferred<debugQueryHook.DebugQueryResult>();
    mockRunQuery.mockReturnValue(answer.promise);
    render(<SupportDebugScreen />);

    fireEvent.click(runButton());
    await act(async () =>
      answer.reject(apiException(400, ['limit must not be less than 1', 'table must be a string'])),
    );

    expect(screen.getByRole('alert')).toHaveTextContent('limit must not be less than 1,table must be a string');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(runButton()).toHaveAttribute('data-loading', 'false');
  });

  it('shows "Endpoint disabled" when the API has switched the endpoint off', async () => {
    mockRunQuery.mockRejectedValue(apiException(403, 'Endpoint disabled'));
    render(<SupportDebugScreen />);

    await act(async () => fireEvent.click(runButton()));

    expect(screen.getByRole('alert')).toHaveTextContent('Endpoint disabled');
  });

  it('shows a column name the API returns twice in both header cells without a key warning', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockRunQuery.mockResolvedValueOnce({ keys: ['id', 'id'], rows: [[1, 1]] });
    render(<SupportDebugScreen />);

    await act(async () => fireEvent.click(runButton()));

    const table = screen.getByRole('table', { name: 'Result' });
    expect(Array.from(table.querySelectorAll('th')).map((th) => th.textContent)).toEqual(['id', 'id']);
    expect(Array.from(table.querySelectorAll('td')).map((td) => td.textContent)).toEqual(['1', '1']);
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('clears the old result and error when the next query runs', async () => {
    mockRunQuery.mockResolvedValueOnce({ keys: ['id'], rows: [[7]] });
    render(<SupportDebugScreen />);
    await act(async () => fireEvent.click(runButton()));
    expect(screen.getByRole('table', { name: 'Result' })).toBeInTheDocument();

    // a text that is not JSON hides the earlier result
    fireEvent.change(query(), { target: { value: 'nope' } });
    await act(async () => fireEvent.click(runButton()));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    // a successful query removes the earlier error
    mockRunQuery.mockResolvedValueOnce({ keys: ['id'], rows: [] });
    fireEvent.change(query(), { target: { value: EXAMPLE_QUERY } });
    await act(async () => fireEvent.click(runButton()));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Result' });
    expect(table.querySelectorAll('tbody tr')).toHaveLength(0);
  });
});
