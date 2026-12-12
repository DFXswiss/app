// SEC-082: a `special-code` of a link is shown to a signed-in customer and added (PUT user/specialCodes) only when
// they confirm it. On develop, WalletContext added it without any action as soon as the session was ready.

const mockAddSpecialCode = jest.fn();
const mockSetParams = jest.fn();
let mockIsLoggedIn = true;
let mockSpecialCode: string | undefined = 'FEE0';

jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
  useUserContext: () => ({ addSpecialCode: mockAddSpecialCode }),
}));

jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  const Stack = ({ children }: any) => React.createElement('div', null, children);
  return {
    StyledButton: ({ label, onClick, isLoading }: any) =>
      React.createElement('button', { type: 'button', onClick, disabled: isLoading }, label),
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
    StyledButtonWidth: { FULL: 'full' },
    StyledHorizontalStack: Stack,
    StyledVerticalStack: Stack,
  };
});

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => ({ specialCode: mockSpecialCode, setParams: mockSetParams }),
}));

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SpecialCodeConfirmation } from '../components/special-code-confirmation';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function click(label: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: label }));
  });
}

describe('SpecialCodeConfirmation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsLoggedIn = true;
    mockSpecialCode = 'FEE0';
  });

  it('shows the code of the link and adds nothing by itself', async () => {
    render(<SpecialCodeConfirmation />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByRole('dialog', { name: 'Special code' })).toBeInTheDocument();
    expect(screen.getByTestId('special-code-value')).toHaveTextContent('FEE0');
    expect(screen.getByText(/only if you trust the sender/)).toBeInTheDocument();
    expect(mockAddSpecialCode).not.toHaveBeenCalled();
  });

  it.each([
    ['without a session', false, 'FEE0'],
    ['without a code', true, undefined],
  ])('shows nothing %s', (_label, isLoggedIn, specialCode) => {
    mockIsLoggedIn = isLoggedIn;
    mockSpecialCode = specialCode;

    const { container } = render(<SpecialCodeConfirmation />);

    expect(container).toBeEmptyDOMElement();
  });

  it('drops the code when the customer dismisses it', async () => {
    render(<SpecialCodeConfirmation />);

    await click('Dismiss');

    expect(mockSetParams).toHaveBeenCalledWith({ specialCode: undefined });
    expect(mockAddSpecialCode).not.toHaveBeenCalled();
  });

  it('adds the code only after the confirmation and then drops it', async () => {
    const request = deferred();
    mockAddSpecialCode.mockReturnValue(request.promise);
    render(<SpecialCodeConfirmation />);

    await click('Add special code');

    expect(mockAddSpecialCode).toHaveBeenCalledWith('FEE0');
    expect(screen.getByRole('button', { name: 'Add special code' })).toBeDisabled();
    expect(mockSetParams).not.toHaveBeenCalled();

    await act(async () => request.resolve());

    await waitFor(() => expect(mockSetParams).toHaveBeenCalledWith({ specialCode: undefined }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add special code' })).toBeEnabled());
  });

  it.each([
    [{ message: 'Invalid special code' }, 'Invalid special code'],
    [{}, 'Unknown error'],
  ])('shows a rejection and keeps the code (%j)', async (apiError, message) => {
    mockAddSpecialCode.mockRejectedValue(apiError);
    render(<SpecialCodeConfirmation />);

    await click('Add special code');

    expect(await screen.findByTestId('error-hint')).toHaveTextContent(message);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add special code' })).toBeEnabled());
    expect(mockSetParams).not.toHaveBeenCalled();
  });

  it('ignores an answer that arrives after the code changed', async () => {
    const first = deferred();
    mockAddSpecialCode.mockReturnValueOnce(first.promise);
    const view = render(<SpecialCodeConfirmation />);
    await click('Add special code');

    mockSpecialCode = 'OTHER';
    view.rerender(<SpecialCodeConfirmation />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('special-code-value')).toHaveTextContent('OTHER');
    expect(screen.getByRole('button', { name: 'Add special code' })).toBeEnabled();

    await act(async () => {
      first.reject({ message: 'late failure' });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(mockSetParams).not.toHaveBeenCalled();
  });

  it('ignores a late success after the code changed', async () => {
    const first = deferred();
    mockAddSpecialCode.mockReturnValueOnce(first.promise);
    const view = render(<SpecialCodeConfirmation />);
    await click('Add special code');

    mockSpecialCode = 'OTHER';
    view.rerender(<SpecialCodeConfirmation />);
    await act(async () => {
      first.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mockSetParams).not.toHaveBeenCalled();
    expect(screen.getByTestId('special-code-value')).toHaveTextContent('OTHER');
  });
});
