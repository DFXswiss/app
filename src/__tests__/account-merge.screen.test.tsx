import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { AccountErrorCode } from 'src/util/account-error-code';

const mockGetMergePreview = jest.fn();
const mockConfirmMerge = jest.fn();
const mockRejectMerge = jest.fn();
const mockNavigate = jest.fn();
const mockSetAuthToken = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  AccountMergeStatus: { OPEN: 'Open', COMPLETED: 'Completed', REJECTED: 'Rejected', EXPIRED: 'Expired' },
  AccountMergeReason: { MAIL: 'Mail', IBAN: 'Iban', IDENT_DOCUMENT: 'IdentDocument' },
  useAuth: () => ({
    getMergePreview: mockGetMergePreview,
    confirmMerge: mockConfirmMerge,
    rejectMerge: mockRejectMerge,
  }),
  useAuthContext: () => ({ setAuthToken: mockSetAuthToken }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledButton: ({ label, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
  StyledLoadingSpinner: () => <div role="progressbar" />,
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

// A plain function, not jest.fn: the test config resets mock implementations before each test.
const mockTranslatedKeys: [string, string][] = [];
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (key: string, text: string, params?: Record<string, string>) => {
      mockTranslatedKeys.push([key, text]);
      return Object.entries(params ?? {}).reduce((t, [name, value]) => t.replace(`{{${name}}}`, value), text);
    },
  }),
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: jest.fn(),
}));

let mockUrlParams: URLSearchParams;
jest.mock('react-router-dom', () => ({
  useSearchParams: () => [mockUrlParams, jest.fn()],
}));

import AccountMergeScreen from '../screens/account-merge.screen';

const OPEN_PREVIEW = {
  status: 'Open',
  reason: 'Mail',
  addresses: ['0x12***1234'],
  accountMail: 'mast***@example.com',
};

const ADD = 'Add wallet address';
const REJECT = 'Reject wallet address';
// A request that lists no address adds another account: its buttons name no address.
const CONFIRM_NEUTRAL = 'Confirm';
const REJECT_NEUTRAL = 'Reject';

function apiError(statusCode: number, message = 'nope', code?: string): Error {
  return Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
}

const EXPIRED = 'Merge request is expired';
const ACCOUNTS_CHANGED = 'Accounts changed since the merge request, please request the merge again';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderOpen(preview: object = OPEN_PREVIEW) {
  mockGetMergePreview.mockResolvedValue(preview);
  const utils = render(<AccountMergeScreen />);
  await screen.findByRole('heading', { name: 'Account merge request' });
  return utils;
}

// The buttons of the rejection prompt the mail's "Reject request" link opens.
const REJECT_REQUEST = 'Reject request';
const REVIEW_REQUEST = 'Review request';

function expectNoButtons() {
  [ADD, REJECT, CONFIRM_NEUTRAL, REJECT_NEUTRAL, REJECT_REQUEST, REVIEW_REQUEST].forEach((name) =>
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument(),
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockTranslatedKeys.length = 0;
  sessionStorage.clear();
  mockUrlParams = new URLSearchParams('otp=the-otp');
});

describe('AccountMerge load', () => {
  // Opening the link must only read the request: no merge, no rejection, no change of the session.
  it('only loads the preview when the page opens', async () => {
    await renderOpen();

    expect(mockGetMergePreview).toHaveBeenCalledTimes(1);
    expect(mockGetMergePreview).toHaveBeenCalledWith('the-otp');
    expect(mockConfirmMerge).not.toHaveBeenCalled();
    expect(mockRejectMerge).not.toHaveBeenCalled();
    expect(mockSetAuthToken).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows a spinner while the preview loads', () => {
    mockGetMergePreview.mockReturnValue(new Promise(() => undefined));

    render(<AccountMergeScreen />);

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expectNoButtons();
  });

  it('redirects to KYC without an otp and calls nothing', () => {
    mockUrlParams = new URLSearchParams();

    render(<AccountMergeScreen />);

    expect(mockNavigate).toHaveBeenCalledWith('/kyc');
    expect(mockGetMergePreview).not.toHaveBeenCalled();
  });

  it('keeps the otp in the address bar, so a reload shows the current state again', async () => {
    await renderOpen();

    expect(mockUrlParams.get('otp')).toBe('the-otp');
  });

  // StrictMode runs the effect, its cleanup, then the effect again on the same instance — the cancellation
  // flag has to be re-armed, or the second run would discard its own preview and leave the spinner.
  it('shows the preview when the effect is invoked twice on the same instance', async () => {
    mockGetMergePreview.mockResolvedValue(OPEN_PREVIEW);

    render(
      <React.StrictMode>
        <AccountMergeScreen />
      </React.StrictMode>,
    );

    expect(await screen.findByRole('button', { name: ADD })).toBeInTheDocument();
    expect(mockConfirmMerge).not.toHaveBeenCalled();
  });

  // The re-armed flag serves the button calls; the preview answer of the first invocation must still be dropped.
  it('keeps the newer preview when the first invocation answers last', async () => {
    const first = deferred<object>();
    const second = deferred<object>();
    mockGetMergePreview.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    render(
      <React.StrictMode>
        <AccountMergeScreen />
      </React.StrictMode>,
    );
    expect(mockGetMergePreview).toHaveBeenCalledTimes(2);

    await act(async () => second.resolve({ status: 'Completed' }));
    await act(async () => first.resolve(OPEN_PREVIEW));

    expect(screen.getByText('Request already confirmed')).toBeInTheDocument();
    expectNoButtons();
  });

  it('keeps the newer preview when the first invocation fails last', async () => {
    const first = deferred<object>();
    const second = deferred<object>();
    mockGetMergePreview.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    render(
      <React.StrictMode>
        <AccountMergeScreen />
      </React.StrictMode>,
    );

    await act(async () => second.resolve(OPEN_PREVIEW));
    await act(async () => first.reject(apiError(404)));

    expect(screen.getByRole('button', { name: ADD })).toBeEnabled();
    expect(screen.queryByText('Invalid link')).not.toBeInTheDocument();
  });

  it('still merges on the click after the effect was invoked twice', async () => {
    mockGetMergePreview.mockResolvedValue(OPEN_PREVIEW);
    mockConfirmMerge.mockResolvedValue({ kycHash: 'hash', accessToken: 'token' });

    render(
      <React.StrictMode>
        <AccountMergeScreen />
      </React.StrictMode>,
    );
    fireEvent.click(await screen.findByRole('button', { name: ADD }));

    expect(await screen.findByText('Wallet address added')).toBeInTheDocument();
    expect(mockSetAuthToken).toHaveBeenCalledWith('token');
  });

  it('ignores a preview that lands after the screen unmounted', async () => {
    const preview = deferred<object>();
    mockGetMergePreview.mockReturnValue(preview.promise);

    const { unmount } = render(<AccountMergeScreen />);
    unmount();

    await act(async () => preview.resolve(OPEN_PREVIEW));

    expect(screen.queryByRole('button', { name: ADD })).not.toBeInTheDocument();
  });

  it('ignores a failed preview that lands after the screen unmounted', async () => {
    const preview = deferred<object>();
    mockGetMergePreview.mockReturnValue(preview.promise);

    const { unmount } = render(<AccountMergeScreen />);
    unmount();

    await act(async () => preview.reject(apiError(500)));

    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('AccountMerge preview', () => {
  it('names the masked address, the masked account and that both end up in one account', async () => {
    await renderOpen();

    expect(screen.getByRole('heading', { name: 'Account merge request' })).toBeInTheDocument();
    expect(
      screen.getByText('This wallet address will be added to the account mast***@example.com:'),
    ).toBeInTheDocument();
    expect(screen.getByText('0x12***1234')).toBeInTheDocument();
    expect(screen.getByText('Afterwards, everything belongs to one single account.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ADD })).toBeEnabled();
    expect(screen.getByRole('button', { name: REJECT })).toBeEnabled();
  });

  it('lists every address when several are added', async () => {
    await renderOpen({ ...OPEN_PREVIEW, addresses: ['0x12***1234', 'bc1q***abcd'] });

    expect(
      screen.getByText('These wallet addresses will be added to the account mast***@example.com:'),
    ).toBeInTheDocument();
    expect(screen.getByText('0x12***1234')).toBeInTheDocument();
    expect(screen.getByText('bc1q***abcd')).toBeInTheDocument();
  });

  it.each([
    [['0x12***1234'], 'This wallet address will be added to an existing account:'],
    [['0x12***1234', 'bc1q***abcd'], 'These wallet addresses will be added to an existing account:'],
    [[], 'Another account will be added to an existing account.'],
    [undefined, 'Another account will be added to an existing account.'],
  ])('describes addresses %p without an account mail', async (addresses, text) => {
    await renderOpen({ status: 'Open', reason: 'Mail', addresses });

    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('describes a request without addresses for an account with a mail', async () => {
    await renderOpen({ ...OPEN_PREVIEW, addresses: [] });

    expect(screen.getByText('Another account will be added to the account mast***@example.com.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it.each([[[]], [undefined]])(
    'offers neutral Confirm and Reject buttons for a request with addresses %p',
    async (addresses) => {
      await renderOpen({ ...OPEN_PREVIEW, addresses });

      expect(screen.getByRole('button', { name: CONFIRM_NEUTRAL })).toBeEnabled();
      expect(screen.getByRole('button', { name: REJECT_NEUTRAL })).toBeEnabled();
      expect(screen.queryByRole('button', { name: ADD })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: REJECT })).not.toBeInTheDocument();
      // the app's shared action labels, so every language reuses its existing "Confirm" and "Reject"
      expect(mockTranslatedKeys).toContainEqual(['general/actions', CONFIRM_NEUTRAL]);
      expect(mockTranslatedKeys).toContainEqual(['general/actions', REJECT_NEUTRAL]);
    },
  );

  it('confirms through the neutral Confirm button', async () => {
    mockConfirmMerge.mockResolvedValue({ kycHash: 'hash', accessToken: 'token' });
    await renderOpen({ ...OPEN_PREVIEW, addresses: [] });

    fireEvent.click(screen.getByRole('button', { name: CONFIRM_NEUTRAL }));

    expect(await screen.findByText('Wallet address added')).toBeInTheDocument();
    expect(mockConfirmMerge).toHaveBeenCalledWith('the-otp');
    expect(mockRejectMerge).not.toHaveBeenCalled();
  });

  it('rejects through the neutral Reject button', async () => {
    mockRejectMerge.mockResolvedValue(undefined);
    await renderOpen({ ...OPEN_PREVIEW, addresses: [] });

    fireEvent.click(screen.getByRole('button', { name: REJECT_NEUTRAL }));

    expect(await screen.findByText('Request rejected')).toBeInTheDocument();
    expect(mockRejectMerge).toHaveBeenCalledWith('the-otp');
    expect(mockConfirmMerge).not.toHaveBeenCalled();
  });

  it('names the wallet address on both buttons when the request lists one', async () => {
    await renderOpen();

    expect(screen.getByRole('button', { name: ADD })).toBeEnabled();
    expect(screen.getByRole('button', { name: REJECT })).toBeEnabled();
    expect(screen.queryByRole('button', { name: CONFIRM_NEUTRAL })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: REJECT_NEUTRAL })).not.toBeInTheDocument();
  });

  it.each([
    ['Mail', 'Both accounts use the same email address.'],
    ['Iban', 'Both accounts use the same IBAN.'],
    ['IdentDocument', 'Both accounts were verified with the same identity document.'],
  ])('explains the reason %s', async (reason, text) => {
    await renderOpen({ ...OPEN_PREVIEW, reason });

    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it.each([
    [
      'mast***@example.com',
      'One of the two accounts has a login key. Whoever holds this key can log in to the account mast***@example.com after the merge.',
    ],
    [
      undefined,
      'One of the two accounts has a login key. Whoever holds this key can log in to the account after the merge.',
    ],
  ])('names a login key and what its holder can do afterwards (account mail %p)', async (accountMail, text) => {
    await renderOpen({ ...OPEN_PREVIEW, accountMail, loginKey: true });

    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('names the login key in the rejection prompt as well', async () => {
    mockUrlParams = new URLSearchParams({ otp: 'the-otp', action: 'reject' });
    mockGetMergePreview.mockResolvedValue({ ...OPEN_PREVIEW, loginKey: true });

    render(<AccountMergeScreen />);

    expect(await screen.findByText(/^One of the two accounts has a login key\./)).toBeInTheDocument();
  });

  it.each([[false], [undefined]])('says nothing about a login key when the API answers %p', async (loginKey) => {
    await renderOpen({ ...OPEN_PREVIEW, loginKey });

    expect(screen.queryByText(/login key/)).not.toBeInTheDocument();
  });

  it.each([['Staff'], [undefined]])('shows no reason line for the reason %p', async (reason) => {
    await renderOpen({ ...OPEN_PREVIEW, reason });

    expect(screen.queryByText(/^Both accounts/)).not.toBeInTheDocument();
  });

  it.each([
    ['Completed', 'Request already confirmed', 'This address has already been added'],
    ['Rejected', 'Request rejected', 'Nothing was merged.'],
    ['Expired', 'Link expired', 'Nothing was merged. Please request the merge again.'],
    ['SomethingNew', 'Link no longer available', 'This request can no longer be confirmed or rejected.'],
  ])('shows the final state for a %s request without buttons', async (status, title, text) => {
    mockGetMergePreview.mockResolvedValue({ status });

    render(<AccountMergeScreen />);

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
    expectNoButtons();
  });

  it('shows an invalid link for an unknown code', async () => {
    mockGetMergePreview.mockRejectedValue(apiError(404, 'Account merge information not found'));

    render(<AccountMergeScreen />);

    expect(await screen.findByText('Invalid link')).toBeInTheDocument();
    expect(screen.getByText('Please check the link in your email.')).toBeInTheDocument();
    expectNoButtons();
  });

  it('shows the error when the preview cannot be loaded', async () => {
    mockGetMergePreview.mockRejectedValue(apiError(400, 'Bad request'));

    render(<AccountMergeScreen />);

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Bad request');
    expectNoButtons();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('AccountMerge add', () => {
  it('merges only on the click and shows the added address', async () => {
    await renderOpen();
    mockConfirmMerge.mockResolvedValue({ kycHash: 'hash', accessToken: 'token' });

    fireEvent.click(screen.getByRole('button', { name: ADD }));

    expect(await screen.findByText('Wallet address added')).toBeInTheDocument();
    expect(screen.getByText('You can now access your account.')).toBeInTheDocument();
    expect(mockConfirmMerge).toHaveBeenCalledTimes(1);
    expect(mockConfirmMerge).toHaveBeenCalledWith('the-otp');
    expect(mockRejectMerge).not.toHaveBeenCalled();
    expect(mockSetAuthToken).toHaveBeenCalledWith('token');
    expectNoButtons();
  });

  it('sends the user to their account with the kycHash', async () => {
    await renderOpen();
    mockConfirmMerge.mockResolvedValue({ kycHash: 'hash', accessToken: 'token' });

    fireEvent.click(screen.getByRole('button', { name: ADD }));
    fireEvent.click(await screen.findByRole('button', { name: 'My account' }));

    expect(mockNavigate).toHaveBeenCalledWith('/account?code=hash');
  });

  it('disables both buttons while the merge runs and sends one call per click', async () => {
    await renderOpen();
    const merge = deferred<object>();
    mockConfirmMerge.mockReturnValue(merge.promise);

    // Both clicks land before React re-renders the disabled button.
    const add = screen.getByRole('button', { name: ADD });
    act(() => {
      add.click();
      add.click();
    });

    await waitFor(() => expect(screen.getByRole('button', { name: ADD })).toBeDisabled());
    expect(screen.getByRole('button', { name: REJECT })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: REJECT }));
    expect(mockConfirmMerge).toHaveBeenCalledTimes(1);
    expect(mockRejectMerge).not.toHaveBeenCalled();

    await act(async () => merge.resolve({ kycHash: 'hash' }));
    expect(screen.getByText('Wallet address added')).toBeInTheDocument();
  });

  it.each([
    [404, 'Account merge information not found', undefined, 'Invalid link'],
    [409, 'Merge request already used', undefined, 'Link already used'],
    [400, EXPIRED, AccountErrorCode.MERGE_REQUEST_EXPIRED, 'Link expired'],
    [400, ACCOUNTS_CHANGED, AccountErrorCode.MERGE_ACCOUNTS_CHANGED, 'Accounts changed'],
  ])('ends on a final state for a %s "%s" answer', async (statusCode, message, code, title) => {
    await renderOpen();
    mockConfirmMerge.mockRejectedValue(apiError(statusCode, message, code));

    fireEvent.click(screen.getByRole('button', { name: ADD }));

    expect(await screen.findByText(title)).toBeInTheDocument();
    expectNoButtons();
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  // The page decides on the code alone: the old message text without the code is an ordinary failure.
  it.each([
    [EXPIRED, 'Link expired'],
    [ACCOUNTS_CHANGED, 'Accounts changed'],
  ])('keeps the preview for a 400 "%s" answer without a code', async (message, title) => {
    await renderOpen();
    mockConfirmMerge.mockRejectedValueOnce(apiError(400, message));

    fireEvent.click(screen.getByRole('button', { name: ADD }));

    expect(await screen.findByTestId('error-hint')).toHaveTextContent(message);
    expect(screen.queryByText(title)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: ADD })).toBeEnabled();
  });

  it('ends on the final state of the code whatever the message says', async () => {
    await renderOpen();
    mockConfirmMerge.mockRejectedValue(apiError(400, 'reworded', AccountErrorCode.MERGE_REQUEST_EXPIRED));

    fireEvent.click(screen.getByRole('button', { name: ADD }));

    expect(await screen.findByText('Link expired')).toBeInTheDocument();
    expectNoButtons();
  });

  it('explains that the accounts changed and nothing was merged', async () => {
    await renderOpen();
    mockConfirmMerge.mockRejectedValue(apiError(400, ACCOUNTS_CHANGED, AccountErrorCode.MERGE_ACCOUNTS_CHANGED));

    fireEvent.click(screen.getByRole('button', { name: ADD }));

    expect(
      await screen.findByText(
        'The accounts have changed since the request. Nothing was merged. Please request the merge again.',
      ),
    ).toBeInTheDocument();
  });

  // Any other failure of the merge leaves the code usable: the person sees why and can try again.
  it.each([
    [400, 'The merge failed for another reason'],
    [500, 'Network error'],
  ])('keeps the preview and shows the %s error so the person can try again', async (statusCode, message) => {
    await renderOpen();
    mockConfirmMerge.mockRejectedValueOnce(apiError(statusCode, message));

    fireEvent.click(screen.getByRole('button', { name: ADD }));

    expect(await screen.findByTestId('error-hint')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: ADD })).toBeEnabled();
    expect(screen.getByRole('button', { name: REJECT })).toBeEnabled();
    expect(mockSetAuthToken).not.toHaveBeenCalled();

    mockConfirmMerge.mockResolvedValueOnce({ kycHash: 'hash' });
    fireEvent.click(screen.getByRole('button', { name: ADD }));

    expect(await screen.findByText('Wallet address added')).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(mockConfirmMerge).toHaveBeenCalledTimes(2);
  });

  // setAuthToken writes global auth context, so a merge that lands after the user left is dropped
  // rather than silently signing them in.
  it('discards the merge when the screen unmounts before it lands', async () => {
    const { unmount } = await renderOpen();
    const merge = deferred<object>();
    mockConfirmMerge.mockReturnValue(merge.promise);

    fireEvent.click(screen.getByRole('button', { name: ADD }));
    unmount();

    await act(async () => merge.resolve({ kycHash: 'hash', accessToken: 'token' }));

    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it('stays silent when the screen unmounts before the merge fails', async () => {
    const { unmount } = await renderOpen();
    const merge = deferred<object>();
    mockConfirmMerge.mockReturnValue(merge.promise);

    fireEvent.click(screen.getByRole('button', { name: ADD }));
    unmount();

    await act(async () => merge.reject(apiError(404)));

    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('AccountMerge reject', () => {
  it('rejects only on the click and confirms that nothing was merged', async () => {
    await renderOpen();
    mockRejectMerge.mockResolvedValue(undefined);

    fireEvent.click(screen.getByRole('button', { name: REJECT }));

    expect(await screen.findByText('Request rejected')).toBeInTheDocument();
    expect(screen.getByText('Nothing was merged. The accounts stay separate.')).toBeInTheDocument();
    expect(mockRejectMerge).toHaveBeenCalledTimes(1);
    expect(mockRejectMerge).toHaveBeenCalledWith('the-otp');
    expect(mockConfirmMerge).not.toHaveBeenCalled();
    expect(mockSetAuthToken).not.toHaveBeenCalled();
    expectNoButtons();
  });

  it('disables both buttons while the rejection runs and sends one call per click', async () => {
    await renderOpen();
    const rejection = deferred<void>();
    mockRejectMerge.mockReturnValue(rejection.promise);

    // Both clicks land before React re-renders the disabled button.
    const reject = screen.getByRole('button', { name: REJECT });
    act(() => {
      reject.click();
      reject.click();
    });

    await waitFor(() => expect(screen.getByRole('button', { name: REJECT })).toBeDisabled());
    expect(screen.getByRole('button', { name: ADD })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: ADD }));
    expect(mockRejectMerge).toHaveBeenCalledTimes(1);
    expect(mockConfirmMerge).not.toHaveBeenCalled();

    await act(async () => rejection.resolve());
    expect(screen.getByText('Request rejected')).toBeInTheDocument();
  });

  it.each([
    [404, 'Account merge information not found', undefined, 'Invalid link'],
    [409, 'Merge request already used', undefined, 'Link already used'],
    [400, EXPIRED, AccountErrorCode.MERGE_REQUEST_EXPIRED, 'Link expired'],
  ])('ends on a final state for a %s "%s" answer', async (statusCode, message, code, title) => {
    await renderOpen();
    mockRejectMerge.mockRejectedValue(apiError(statusCode, message, code));

    fireEvent.click(screen.getByRole('button', { name: REJECT }));

    expect(await screen.findByText(title)).toBeInTheDocument();
    expectNoButtons();
  });

  it('keeps the preview for an expired message without its code', async () => {
    await renderOpen();
    mockRejectMerge.mockRejectedValueOnce(apiError(400, EXPIRED));

    fireEvent.click(screen.getByRole('button', { name: REJECT }));

    expect(await screen.findByTestId('error-hint')).toHaveTextContent(EXPIRED);
    expect(screen.getByRole('button', { name: REJECT })).toBeEnabled();
  });

  it('keeps the preview and shows any other error so the person can try again', async () => {
    await renderOpen();
    mockRejectMerge.mockRejectedValueOnce(apiError(500, 'Network error'));

    fireEvent.click(screen.getByRole('button', { name: REJECT }));

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Network error');
    expect(screen.getByRole('button', { name: REJECT })).toBeEnabled();

    mockRejectMerge.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole('button', { name: REJECT }));

    expect(await screen.findByText('Request rejected')).toBeInTheDocument();
  });

  it('stays silent when the screen unmounts before the rejection lands', async () => {
    const { unmount } = await renderOpen();
    const rejection = deferred<void>();
    mockRejectMerge.mockReturnValue(rejection.promise);

    fireEvent.click(screen.getByRole('button', { name: REJECT }));
    unmount();

    await act(async () => rejection.resolve());

    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('AccountMerge rejection prompt (action=reject)', () => {
  beforeEach(() => {
    mockUrlParams = new URLSearchParams('otp=the-otp&action=reject');
  });

  it('only loads the preview when the page opens: no rejection, merge or abuse report on open', async () => {
    await renderOpen();

    expect(mockGetMergePreview).toHaveBeenCalledTimes(1);
    expect(mockGetMergePreview).toHaveBeenCalledWith('the-otp');
    expect(mockRejectMerge).not.toHaveBeenCalled();
    expect(mockConfirmMerge).not.toHaveBeenCalled();
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it('stays read-only when the page is opened again and again (reload, prefetch, scanner)', async () => {
    mockGetMergePreview.mockResolvedValue(OPEN_PREVIEW);

    for (let i = 0; i < 3; i++) {
      const { unmount } = render(<AccountMergeScreen />);
      await screen.findByRole('button', { name: REJECT_REQUEST });
      unmount();
    }

    expect(mockGetMergePreview).toHaveBeenCalledTimes(3);
    expect(mockRejectMerge).not.toHaveBeenCalled();
    expect(mockConfirmMerge).not.toHaveBeenCalled();
  });

  it('explains the request and the rejection, and offers no confirmation', async () => {
    await renderOpen();

    expect(
      screen.getByText('This wallet address will be added to the account mast***@example.com:'),
    ).toBeInTheDocument();
    expect(screen.getByText('0x12***1234')).toBeInTheDocument();
    expect(
      screen.getByText('Rejecting stops this request. Nothing is merged, and the link can no longer be used.'),
    ).toBeInTheDocument();
    expect(screen.getByText('If you did not make this request, reject it. Never confirm it.')).toBeInTheDocument();

    // Reject leads, Review follows; both are real, enabled buttons reachable with the keyboard
    const buttons = screen.getAllByRole('button').map((b) => b.textContent);
    expect(buttons).toEqual([REJECT_REQUEST, REVIEW_REQUEST]);
    expect(screen.getByRole('button', { name: REJECT_REQUEST })).toBeEnabled();
    expect(screen.getByRole('button', { name: REVIEW_REQUEST })).toBeEnabled();
    expect(screen.queryByRole('button', { name: ADD })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CONFIRM_NEUTRAL })).not.toBeInTheDocument();
    expect(mockTranslatedKeys).toContainEqual(['screens/kyc', REJECT_REQUEST]);
    expect(mockTranslatedKeys).toContainEqual(['screens/kyc', REVIEW_REQUEST]);
  });

  it('rejects only on the explicit final click and shows the outcome', async () => {
    await renderOpen();
    mockRejectMerge.mockResolvedValue(undefined);

    fireEvent.click(screen.getByRole('button', { name: REJECT_REQUEST }));

    expect(await screen.findByText('Request rejected')).toBeInTheDocument();
    expect(screen.getByText('Nothing was merged. The accounts stay separate.')).toBeInTheDocument();
    expect(mockRejectMerge).toHaveBeenCalledTimes(1);
    expect(mockRejectMerge).toHaveBeenCalledWith('the-otp');
    expect(mockConfirmMerge).not.toHaveBeenCalled();
    expectNoButtons();
  });

  it('sends one rejection for a double click and disables both buttons while it runs', async () => {
    await renderOpen();
    const rejection = deferred<void>();
    mockRejectMerge.mockReturnValue(rejection.promise);

    const reject = screen.getByRole('button', { name: REJECT_REQUEST });
    act(() => {
      reject.click();
      reject.click();
    });

    await waitFor(() => expect(screen.getByRole('button', { name: REJECT_REQUEST })).toBeDisabled());
    expect(screen.getByRole('button', { name: REVIEW_REQUEST })).toBeDisabled();
    expect(mockRejectMerge).toHaveBeenCalledTimes(1);

    await act(async () => rejection.resolve());
    expect(screen.getByText('Request rejected')).toBeInTheDocument();
  });

  it('switches to the review without any call, keeping the existing confirmation flow', async () => {
    await renderOpen();
    mockConfirmMerge.mockResolvedValue({ kycHash: 'hash', accessToken: 'token' });

    fireEvent.click(screen.getByRole('button', { name: REVIEW_REQUEST }));

    expect(await screen.findByRole('button', { name: ADD })).toBeEnabled();
    expect(screen.getByRole('button', { name: REJECT })).toBeEnabled();
    expect(mockGetMergePreview).toHaveBeenCalledTimes(1);
    expect(mockRejectMerge).not.toHaveBeenCalled();
    expect(mockConfirmMerge).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: ADD }));
    expect(await screen.findByText('Wallet address added')).toBeInTheDocument();
    expect(mockConfirmMerge).toHaveBeenCalledWith('the-otp');
  });

  it.each([
    [404, 'Account merge information not found', undefined, 'Invalid link'],
    [409, 'Merge request already used', undefined, 'Link already used'],
    // the reject route answers an expired request with this code (checkUsable in the API's account merge service)
    [400, EXPIRED, AccountErrorCode.MERGE_REQUEST_EXPIRED, 'Link expired'],
  ])('ends on a final state for a %s "%s" answer to the rejection', async (statusCode, message, code, title) => {
    await renderOpen();
    mockRejectMerge.mockRejectedValue(apiError(statusCode, message, code));

    fireEvent.click(screen.getByRole('button', { name: REJECT_REQUEST }));

    expect(await screen.findByText(title)).toBeInTheDocument();
    expectNoButtons();
  });

  it('keeps the prompt for an expired message without its code', async () => {
    await renderOpen();
    mockRejectMerge.mockRejectedValueOnce(apiError(400, EXPIRED));

    fireEvent.click(screen.getByRole('button', { name: REJECT_REQUEST }));

    expect(await screen.findByTestId('error-hint')).toHaveTextContent(EXPIRED);
    expect(screen.getByRole('button', { name: REJECT_REQUEST })).toBeEnabled();
  });

  it('keeps the prompt and shows any other error so the person can retry', async () => {
    await renderOpen();
    mockRejectMerge.mockRejectedValueOnce(apiError(500, 'Network error'));

    fireEvent.click(screen.getByRole('button', { name: REJECT_REQUEST }));

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Network error');
    expect(screen.getByRole('button', { name: REJECT_REQUEST })).toBeEnabled();

    mockRejectMerge.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole('button', { name: REJECT_REQUEST }));

    expect(await screen.findByText('Request rejected')).toBeInTheDocument();
    expect(mockRejectMerge).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['Completed', 'Request already confirmed'],
    ['Rejected', 'Request rejected'],
    ['Expired', 'Link expired'],
  ])('shows the final state of a %s request without any button', async (status, title) => {
    mockGetMergePreview.mockResolvedValue({ status });

    render(<AccountMergeScreen />);

    expect(await screen.findByText(title)).toBeInTheDocument();
    expectNoButtons();
    expect(mockRejectMerge).not.toHaveBeenCalled();
  });

  it('shows an invalid link for an unknown code without rejecting', async () => {
    mockGetMergePreview.mockRejectedValue(apiError(404, 'Account merge information not found'));

    render(<AccountMergeScreen />);

    expect(await screen.findByText('Invalid link')).toBeInTheDocument();
    expectNoButtons();
    expect(mockRejectMerge).not.toHaveBeenCalled();
  });

  it.each([['confirm'], ['REJECT'], ['']])('treats action=%p as the review', async (action) => {
    mockUrlParams = new URLSearchParams({ otp: 'the-otp', action });

    await renderOpen();

    expect(screen.getByRole('button', { name: ADD })).toBeEnabled();
    expect(screen.queryByRole('button', { name: REJECT_REQUEST })).not.toBeInTheDocument();
    expect(mockConfirmMerge).not.toHaveBeenCalled();
    expect(mockRejectMerge).not.toHaveBeenCalled();
  });
});

describe('AccountMerge return-url', () => {
  const SELL_QUERY = 'amount-in=0.2&asset-in=ETH&redirect-uri=https%3A%2F%2Fpartner.example%2Freturn';
  const originalLocation = window.location;
  const mockAssign = jest.fn();

  beforeEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: { origin: 'http://localhost', assign: mockAssign },
    });
  });

  afterAll(() => {
    Object.defineProperty(window, 'location', { configurable: true, writable: true, value: originalLocation });
  });

  function withReturnUrl(value: string) {
    mockUrlParams = new URLSearchParams({ otp: 'the-otp', 'return-url': value });
  }

  async function confirmMerge(result: object = { kycHash: 'hash', accessToken: 'token' }) {
    mockConfirmMerge.mockResolvedValue(result);
    await renderOpen();
    fireEvent.click(screen.getByRole('button', { name: ADD }));
    fireEvent.click(await screen.findByRole('button', { name: 'My account' }));
  }

  it('continues to a same-origin return-url with the page parameters and the session', async () => {
    withReturnUrl(`http://localhost/sell?${SELL_QUERY}`);

    await confirmMerge();

    expect(mockSetAuthToken).toHaveBeenCalledWith('token');
    expect(mockAssign).toHaveBeenCalledWith(`http://localhost/sell?${SELL_QUERY}&session=token`);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('continues to a return-url given as a path on the current origin', async () => {
    withReturnUrl('/sell?amount-in=0.2');

    await confirmMerge();

    expect(mockAssign).toHaveBeenCalledWith('http://localhost/sell?amount-in=0.2&session=token');
  });

  // Confirmed where nobody is signed in: the API answers without an access token, and the return page would
  // only ask for a login, so the account is opened by its code.
  it('opens the account by its code instead of the return-url when the merge returns no access token', async () => {
    withReturnUrl(`http://localhost/sell?${SELL_QUERY}`);

    await confirmMerge({ kycHash: 'hash' });

    expect(mockSetAuthToken).toHaveBeenCalledWith(undefined);
    expect(mockNavigate).toHaveBeenCalledWith('/account?code=hash');
    expect(mockAssign).not.toHaveBeenCalled();
  });

  // The return-url is whatever the caller sent as `redirectUri` on the contact step; the API checks only its origin.
  // Login parameters in it would make the return page sign in to a foreign wallet or apply a foreign session.
  const FOREIGN_LOGIN_QUERIES = [
    ['session', 'session=foreign-session'],
    ['address and signature', 'address=0xforeign&signature=0xsignature'],
    ['code', 'code=foreign-code'],
  ];

  it.each(FOREIGN_LOGIN_QUERIES)(
    'drops %s from the return-url and sends only the session from the access token',
    async (_name, query) => {
      withReturnUrl(`http://localhost/sell?${query}&amount-in=0.2`);

      await confirmMerge();

      expect(mockAssign).toHaveBeenCalledWith('http://localhost/sell?amount-in=0.2&session=token');
    },
  );

  it.each(FOREIGN_LOGIN_QUERIES)(
    'does not follow a return-url carrying %s without an access token',
    async (_name, query) => {
      withReturnUrl(`http://localhost/sell?${query}&amount-in=0.2`);

      await confirmMerge({ kycHash: 'hash' });

      expect(mockNavigate).toHaveBeenCalledWith('/account?code=hash');
      expect(mockAssign).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['a foreign origin', 'https://evil.example/sell'],
    ['a javascript: URL', 'javascript:alert(1)'],
    ['a protocol-relative URL', '//evil.example/sell'],
    ['an unparsable URL', 'http://'],
    ['an empty value', ''],
  ])('ignores %s and opens the account', async (_name, value) => {
    withReturnUrl(value);

    await confirmMerge();

    expect(mockNavigate).toHaveBeenCalledWith('/account?code=hash');
    expect(mockAssign).not.toHaveBeenCalled();
  });

  it('opens the account when there is no return-url', async () => {
    await confirmMerge();

    expect(mockNavigate).toHaveBeenCalledWith('/account?code=hash');
    expect(mockAssign).not.toHaveBeenCalled();
  });
});

// One failed answer that can pass (a network error or a 5xx) must not leave the page of the mail link with an error.
describe('AccountMerge after a failed answer that can pass', () => {
  it('asks for the preview again and shows it, without an error', async () => {
    mockGetMergePreview.mockRejectedValueOnce(apiError(503, 'Service Unavailable')).mockResolvedValue(OPEN_PREVIEW);

    render(<AccountMergeScreen />);

    // while it waits to ask again the page loads: no request, no error
    await act(async () => undefined);
    expect(mockGetMergePreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Account merge request' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

    expect(
      await screen.findByRole('heading', { name: 'Account merge request' }, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(mockGetMergePreview).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });
});
