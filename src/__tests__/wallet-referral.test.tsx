// The referral page of the passkey wallet (/wallet/referral, switch walletReferral): the referral link and the
// invitations of the account page in the design of the wallet. The DFX API answers are the test's own: invented people,
// e-mail addresses under example.com and the default code 000-000, which belongs to nobody.
process.env.REACT_APP_PUBLIC_URL = 'https://app.example';

const mockGetUser = jest.fn();
const mockGetRef = jest.fn();
const mockGetRecommendations = jest.fn();
const mockCreateRecommendation = jest.fn();
const mockConfirmRecommendation = jest.fn();
const mockRejectRecommendation = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useUser: () => ({ getUser: mockGetUser, getRef: mockGetRef }),
  useRecommendation: () => ({
    getRecommendations: mockGetRecommendations,
    createRecommendation: mockCreateRecommendation,
    confirmRecommendation: mockConfirmRecommendation,
    rejectRecommendation: mockRejectRecommendation,
  }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'SM', LG: 'LG' },
  StyledLoadingSpinner: ({ size }: { size: string }) => <span data-testid="spinner" data-size={size} />,
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (namespace: string, key: string) => (namespace === 'screens/recommendation' ? `R:${key}` : key),
    translateError: (key: string) => `error:${key}`,
  }),
}));
jest.mock('../contexts/window.context', () => ({ useWindowContext: () => ({ width: 390 }) }));

import {
  Recommendation,
  RecommendationMethod,
  RecommendationStatus,
  RecommendationType,
  Utils,
} from '@dfx.swiss/react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import WalletReferral, { NOT_VERIFIED, RECOMMENDATION_ERRORS } from '../components/home/wallet-referral';
import { invitationLink, referralLink } from '../util/referral-link';
import { formatSwissDate } from '../util/utils';

const writeText = jest.fn<Promise<void>, [string]>();
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
const execCommand = jest.fn<boolean, [string]>();
Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });

const REFERRAL = {
  code: '000-000',
  commission: 0.0025,
  volume: 65000,
  credit: 162.5,
  paidCredit: 120,
  userCount: 7,
  activeUserCount: 4,
};

// The GET /v2/user answer of an account at this KYC level: the API sends canRecommend from level 50
// (customer-kyc-access.ts of DFXswiss/backend).
function user(level: number) {
  return { kyc: { level }, capabilities: { canRecommend: level >= 50 } };
}

function recommendation(patch: Partial<Recommendation> & { id: number }): Recommendation {
  return {
    status: RecommendationStatus.CREATED,
    type: RecommendationType.INVITATION,
    method: RecommendationMethod.RECOMMENDATION_CODE,
    expirationDate: new Date('2027-01-31T00:00:00Z'),
    ...patch,
  };
}

const REQUEST = recommendation({
  id: 9,
  type: RecommendationType.REQUEST,
  status: RecommendationStatus.PENDING,
  method: RecommendationMethod.MAIL,
  name: 'Mira Beispiel',
  mail: 'mira@example.com',
});
const INVITATIONS = [
  recommendation({ id: 3, name: 'Erika Example', mail: 'erika@example.com', code: '000-000' }),
  recommendation({ id: 5, name: 'Jonas Probe', status: RecommendationStatus.COMPLETED }),
  recommendation({ id: 4, name: 'Lea Test', status: RecommendationStatus.EXPIRED }),
  recommendation({ id: 6, name: 'Noah Muster', status: RecommendationStatus.REJECTED }),
  recommendation({ id: 7, name: 'Tim Pending', status: RecommendationStatus.PENDING }),
];

function verified(list: Recommendation[] = [REQUEST, ...INVITATIONS]): void {
  mockGetUser.mockResolvedValue(user(50));
  mockGetRef.mockResolvedValue(REFERRAL);
  mockGetRecommendations.mockImplementation(async () => [...list]);
}

async function renderPage() {
  const view = render(<WalletReferral />);
  await act(async () => undefined);
  return view;
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(element);
  });
}

// The group headings and the button Create Invitation of the page, in the order of the DOM.
function order(): string[] {
  return Array.from(screen.getByTestId('wallet-referral').querySelectorAll('h2, button'))
    .filter((element) => element.tagName === 'H2' || element.textContent === 'R:Create Invitation')
    .map((element) => (element.tagName === 'H2' ? (element.textContent ?? '') : 'button'));
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog', { name: 'R:Create Invitation' });
}

async function type(label: string, value: string): Promise<void> {
  const field = within(sheet()).getByLabelText(label);
  await act(async () => {
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  writeText.mockResolvedValue(undefined);
  execCommand.mockReturnValue(false);
  mockConfirmRecommendation.mockResolvedValue(undefined);
  mockRejectRecommendation.mockResolvedValue(undefined);
  mockCreateRecommendation.mockResolvedValue(REQUEST);
});

afterEach(() => {
  jest.useRealTimers();
});

describe('WalletReferral', () => {
  it('shows the skeleton in the order of the page while the account loads, then the groups', async () => {
    const answer = deferred<typeof REFERRAL>();
    mockGetUser.mockResolvedValue(user(50));
    mockGetRef.mockReturnValue(answer.promise);
    mockGetRecommendations.mockResolvedValue([REQUEST, ...INVITATIONS]);
    render(<WalletReferral />);
    const skeleton = screen.getByRole('status', { name: 'Loading…' });
    // The outline in the order of the page: a group, the button, a group.
    expect(Array.from(skeleton.children).map((part) => part.className.split(' ')[0])).toEqual([
      'mb-2',
      'h-[182px]',
      'mt-5',
      'mb-2',
      'h-[182px]',
    ]);
    expect(skeleton.children[2]).toHaveClass('h-[52px]', 'rounded-[12px]');
    expect(mockGetRecommendations).not.toHaveBeenCalled();

    await act(async () => answer.resolve(REFERRAL));
    expect(screen.queryByRole('status', { name: 'Loading…' })).not.toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
    expect(headings).toEqual(['Referral', 'R:Pending Requests', 'R:Your Invitations']);
    // The first group sits closer to the page title, as in the settings.
    expect(screen.getByRole('heading', { name: 'Referral' })).toHaveClass('mt-3');
    expect(screen.getByRole('heading', { name: 'R:Pending Requests' })).toHaveClass('mt-6');
    const create = screen.getByRole('button', { name: 'R:Create Invitation' });
    expect(create).toHaveClass('min-h-[52px]', 'rounded-[12px]');
  });

  it('shows the referral link, the commission and the stats and copies the link of the account page', async () => {
    verified();
    await renderPage();
    expect(screen.getByText('Referral link').parentElement).toHaveTextContent('000-000');
    expect(screen.getByText('Referral commission').parentElement).toHaveTextContent('0.25%');

    const copy = screen.getByRole('button', { name: 'R:Copy referral link' });
    await click(copy);
    expect(writeText).toHaveBeenCalledWith(referralLink('000-000'));
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(screen.getAllByRole('status').some((status) => status.textContent === 'Copied')).toBe(true);

    const stats = screen.getByRole('button', { name: 'Your referral stats' });
    expect(stats).toHaveAttribute('aria-expanded', 'false');
    await click(stats);
    expect(stats).toHaveAttribute('aria-expanded', 'true');
    const details = document.getElementById(stats.getAttribute('aria-controls') as string) as HTMLElement;
    const values = within(details)
      .getAllByRole('definition')
      .map((value) => value.textContent);
    expect(values).toEqual([
      `${Utils.formatAmount(65000)} EUR`,
      `${Utils.formatAmount(162.5)} EUR`,
      `${Utils.formatAmount(120)} EUR`,
      '7',
      '4',
    ]);
    expect(
      within(details)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(['Volume', 'Credit', 'Paid credit', 'User count', 'Active user count']);
    await click(stats);
    expect(stats).toHaveAttribute('aria-expanded', 'false');
  });

  it('says so when the clipboard refuses the copy, and the control returns after a while', async () => {
    jest.useFakeTimers();
    verified();
    writeText.mockRejectedValue(new Error('denied'));
    await renderPage();
    await click(screen.getByRole('button', { name: 'R:Copy referral link' }));
    expect(screen.getByRole('button', { name: 'Clipboard is not available.' })).toHaveClass('text-dfxRedBlue-400');
    await act(async () => {
      jest.advanceTimersByTime(4000);
    });
    expect(screen.getByRole('button', { name: 'R:Copy referral link' })).toBeInTheDocument();
  });

  it('lists the invitations with their status colour and opens one with its e-mail, code, link and expiry', async () => {
    verified();
    await renderPage();
    const invitations = screen.getByRole('heading', { name: 'R:Your Invitations' }).nextElementSibling as HTMLElement;
    // Newest first, as on the account page; the request is not among them.
    const listed = within(invitations).getAllByRole('button');
    expect(listed.map((row) => row.textContent)).toEqual([
      'Tim PendingR:Pending',
      'Noah MusterR:Rejected',
      'Jonas ProbeR:Completed',
      'Lea TestR:Expired',
      'Erika ExampleR:Created',
    ]);
    const rows = [listed[4], listed[2]];
    const tone = (name: string) => within(invitations).getByText(`R:${name}`).className;
    expect(tone('Created')).toContain('text-dfxYellow-700');
    expect(tone('Pending')).toContain('text-dfxYellow-700');
    expect(tone('Completed')).toContain('text-dfxGreen-300');
    expect(tone('Expired')).toContain('text-dfxGray-800');
    expect(tone('Rejected')).toContain('text-dfxRedBlue-400');

    await click(rows[0]);
    expect(rows[0]).toHaveAttribute('aria-expanded', 'true');
    const details = document.getElementById(rows[0].getAttribute('aria-controls') as string) as HTMLElement;
    expect(
      within(details)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(['Email', 'R:Code', 'Link', 'Expiry date']);
    expect(within(details).getByText('erika@example.com')).toHaveAttribute('title', 'erika@example.com');
    expect(within(details).getByText(formatSwissDate(INVITATIONS[0].expirationDate as Date))).toBeInTheDocument();
    // The link is shortened once, before its code: the code at its end always shows, the whole link is its title.
    const link = invitationLink('000-000');
    const [codeValue, linkValue] = within(details).getAllByRole('definition').slice(1, 3);
    const linkText = linkValue.firstElementChild as HTMLElement;
    expect(linkText).toHaveAttribute('title', link);
    expect(linkText.textContent).toBe(link);
    const [head, tail] = Array.from(linkText.children);
    expect(head).toHaveClass('truncate', 'w-0', 'flex-1');
    expect(tail).toHaveTextContent(/^000-000$/);
    expect(tail).toHaveClass('shrink-0', 'whitespace-nowrap');
    // The copy control sits in the value, so both move below the label together where they do not fit beside it.
    expect(within(linkValue).getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    // The code is never shortened either.
    expect((codeValue.firstElementChild as HTMLElement).lastElementChild).toHaveTextContent(/^000-000$/);
    expect(within(codeValue).getByRole('button', { name: 'R:Copy code' })).toBeInTheDocument();
    await click(within(details).getByRole('button', { name: 'R:Copy code' }));
    expect(writeText).toHaveBeenLastCalledWith('000-000');
    await click(within(details).getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenLastCalledWith(invitationLink('000-000'));

    // Another invitation without e-mail and code shows only what it has; one open at a time.
    await click(rows[1]);
    expect(rows[0]).toHaveAttribute('aria-expanded', 'false');
    const other = document.getElementById(rows[1].getAttribute('aria-controls') as string) as HTMLElement;
    expect(
      within(other)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(['Expiry date']);
  });

  it('leaves out the expiry of an invitation that has none and shows a nameless one without a name', async () => {
    verified([recommendation({ id: 1, expirationDate: undefined, code: '000-000' })]);
    await renderPage();
    const row = screen.getByRole('button', { name: /R:Created/ });
    expect(row.textContent).toBe('R:Created');
    await click(row);
    const details = document.getElementById(row.getAttribute('aria-controls') as string) as HTMLElement;
    expect(
      within(details)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(['R:Code', 'Link']);
  });

  it('confirms and rejects a pending request with its loading state and loads the list again', async () => {
    verified();
    await renderPage();
    const request = screen.getByRole('region', { name: 'Mira Beispiel' });
    expect(request).toHaveTextContent('mira@example.com');
    const confirmAnswer = deferred<void>();
    mockConfirmRecommendation.mockReturnValueOnce(confirmAnswer.promise);
    await click(within(request).getByRole('button', { name: 'Confirm' }));
    expect(mockConfirmRecommendation).toHaveBeenCalledWith(REQUEST.id);
    const [confirm, reject] = within(request).getAllByRole('button');
    expect(confirm).toBeDisabled();
    expect(reject).toBeDisabled();
    expect(confirm).toHaveAttribute('aria-busy', 'true');
    // A busy button keeps its label and its name, without a spinner.
    expect(confirm).toHaveAccessibleName('Confirm');
    expect(confirm).toHaveTextContent('Confirm');
    expect(within(request).queryByTestId('spinner')).not.toBeInTheDocument();
    expect(reject).toHaveTextContent('Reject');
    await act(async () => confirmAnswer.resolve());
    expect(mockGetRecommendations).toHaveBeenCalledTimes(2);

    const rejectAnswer = deferred<void>();
    mockRejectRecommendation.mockReturnValueOnce(rejectAnswer.promise);
    const again = screen.getByRole('region', { name: 'Mira Beispiel' });
    await click(within(again).getByRole('button', { name: 'Reject' }));
    expect(mockRejectRecommendation).toHaveBeenCalledWith(REQUEST.id);
    const [confirmNow, rejectNow] = within(again).getAllByRole('button');
    expect(rejectNow).toHaveAttribute('aria-busy', 'true');
    expect(rejectNow).toBeDisabled();
    expect(rejectNow).toHaveAccessibleName('Reject');
    expect(rejectNow).toHaveTextContent('Reject');
    expect(within(again).queryByTestId('spinner')).not.toBeInTheDocument();
    expect(confirmNow).toHaveTextContent('Confirm');
    await act(async () => rejectAnswer.resolve());
    expect(mockGetRecommendations).toHaveBeenCalledTimes(3);
    expect(within(again).getByRole('button', { name: 'Confirm' })).toBeEnabled();
  });

  it('shows a refused request action at its request, a known message translated and an unknown one as sent', async () => {
    verified();
    await renderPage();
    mockConfirmRecommendation.mockRejectedValueOnce({ message: 'Missing KYC' });
    await click(screen.getByRole('button', { name: 'Confirm' }));
    const request = screen.getByRole('region', { name: 'Mira Beispiel' });
    expect(within(request).getByRole('alert')).toHaveTextContent(`R:${RECOMMENDATION_ERRORS['Missing KYC']}`);

    mockRejectRecommendation.mockRejectedValueOnce({ message: 'Something new' });
    await click(screen.getByRole('button', { name: 'Reject' }));
    expect(within(request).getByRole('alert')).toHaveTextContent('Something new');

    mockRejectRecommendation.mockRejectedValueOnce({});
    await click(screen.getByRole('button', { name: 'Reject' }));
    expect(within(request).getByRole('alert')).toHaveTextContent('Unknown error');
  });

  it('lists a request that is no longer pending among the invitations, not as a request to answer', async () => {
    verified([{ ...REQUEST, status: RecommendationStatus.COMPLETED }]);
    await renderPage();
    expect(screen.queryByRole('heading', { name: 'R:Pending Requests' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
    const invitations = screen.getByRole('heading', { name: 'R:Your Invitations' }).nextElementSibling as HTMLElement;
    expect(within(invitations).getByRole('button').textContent).toBe('Mira BeispielR:Completed');
  });

  it('shows a request without name and e-mail with its buttons only', async () => {
    verified([{ ...REQUEST, name: undefined, mail: undefined }]);
    await renderPage();
    const group = screen.getByRole('heading', { name: 'R:Pending Requests' }).nextElementSibling as HTMLElement;
    const request = group.querySelector('section') as HTMLElement;
    expect(request).not.toHaveAttribute('aria-label');
    expect(request.textContent).toBe('ConfirmReject');
  });

  it('shows no groups without requests and invitations, and keeps the button', async () => {
    verified([]);
    await renderPage();
    expect(screen.queryByRole('heading', { name: 'R:Pending Requests' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'R:Your Invitations' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'R:Create Invitation' })).toBeInTheDocument();
  });

  it('shows the hint without a ref code below KYC level 50, asks for no recommendations and offers no way out', async () => {
    mockGetUser.mockResolvedValue(user(30));
    mockGetRef.mockResolvedValue({ ...REFERRAL, code: undefined });
    await renderPage();
    const hint = screen.getByTestId('wallet-referral-not-verified');
    expect(hint).toHaveTextContent(`R:${NOT_VERIFIED}`);
    // A tinted box like the passkey tile of the settings, not loose grey text.
    expect(hint).toHaveClass('rounded-[16px]', 'bg-dfxBlue-100', 'px-4', 'py-[14px]', 'text-base');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(mockGetRecommendations).not.toHaveBeenCalled();
  });

  // GET /v2/user/ref of the DFX API answers a new, unverified account with status 200 and a body without code (the
  // backend maps user.ref as it is and counts 0 users without a ref code); it does not refuse the request.
  it('shows the hint for the answer the DFX API gives a new account without ref code, not that DFX could not be reached', async () => {
    mockGetUser.mockResolvedValue(user(0));
    mockGetRef.mockResolvedValue({
      code: null,
      commission: 0,
      volume: 0,
      credit: 0,
      paidCredit: 0,
      userCount: 0,
      activeUserCount: 0,
      payoutAsset: { id: 1, name: 'BTC', blockchain: 'Bitcoin' },
    });
    await renderPage();
    expect(screen.getByTestId('wallet-referral-not-verified')).toHaveTextContent(`R:${NOT_VERIFIED}`);
    expect(screen.queryByText(/DFX could not be reached/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Referral' })).not.toBeInTheDocument();
    expect(mockGetRecommendations).not.toHaveBeenCalled();
  });

  it('treats an account without user or ref answer as not verified', async () => {
    mockGetUser.mockResolvedValue(undefined);
    mockGetRef.mockResolvedValue(undefined);
    await renderPage();
    expect(screen.getByTestId('wallet-referral-not-verified')).toBeInTheDocument();
  });

  it('shows the referral group alone for a ref code below KYC level 50, as the account page does', async () => {
    mockGetUser.mockResolvedValue(user(20));
    mockGetRef.mockResolvedValue(REFERRAL);
    await renderPage();
    expect(screen.getByRole('heading', { name: 'Referral' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'R:Create Invitation' })).not.toBeInTheDocument();
    expect(mockGetRecommendations).not.toHaveBeenCalled();
  });

  // The API decides whether the account may recommend: the page reads canRecommend, not the KYC level.
  it('shows no recommendations to a level-50 account of an API that sends no canRecommend', async () => {
    mockGetUser.mockResolvedValue({ kyc: { level: 50 } });
    mockGetRef.mockResolvedValue({ ...REFERRAL, code: undefined });
    await renderPage();
    expect(screen.getByTestId('wallet-referral-not-verified')).toHaveTextContent(`R:${NOT_VERIFIED}`);
    expect(screen.queryByRole('button', { name: 'R:Create Invitation' })).not.toBeInTheDocument();
    expect(mockGetRecommendations).not.toHaveBeenCalled();
  });

  it('shows no recommendations to a level-50 account the API refuses them', async () => {
    mockGetUser.mockResolvedValue({ kyc: { level: 50 }, capabilities: { canRecommend: false } });
    mockGetRef.mockResolvedValue(REFERRAL);
    await renderPage();
    expect(screen.getByRole('heading', { name: 'Referral' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'R:Create Invitation' })).not.toBeInTheDocument();
    expect(mockGetRecommendations).not.toHaveBeenCalled();
  });

  it('offers the recommendations wherever the API sends canRecommend, whatever the KYC level', async () => {
    mockGetUser.mockResolvedValue({ kyc: { level: 30 }, capabilities: { canRecommend: true } });
    mockGetRef.mockResolvedValue({ ...REFERRAL, code: undefined });
    mockGetRecommendations.mockResolvedValue([]);
    await renderPage();
    expect(screen.getByRole('button', { name: 'R:Create Invitation' })).toBeInTheDocument();
    expect(mockGetRecommendations).toHaveBeenCalled();
  });

  it('starts with the first group of recommendations when there is no ref code', async () => {
    mockGetUser.mockResolvedValue(user(50));
    mockGetRef.mockResolvedValue({ ...REFERRAL, code: undefined });
    mockGetRecommendations.mockResolvedValue([REQUEST]);
    await renderPage();
    expect(screen.queryByRole('heading', { name: 'Referral' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'R:Pending Requests' })).toHaveClass('mt-3');

    // Without a ref code and requests the button comes first, at the distance of a first group.
    mockGetRecommendations.mockResolvedValue(INVITATIONS);
    await click(screen.getByRole('button', { name: 'Confirm' }));
    expect(order()).toEqual(['button', 'R:Your Invitations']);
    expect(screen.getByRole('button', { name: 'R:Create Invitation' })).toHaveClass('mt-3');
    expect(screen.getByRole('button', { name: 'R:Create Invitation' })).not.toHaveClass('mt-5');
    expect(screen.getByRole('heading', { name: 'R:Your Invitations' })).toHaveClass('mt-6');
  });

  it.each([
    ['all groups', true, [REQUEST, ...INVITATIONS], ['Referral', 'R:Pending Requests', 'button', 'R:Your Invitations']],
    ['no requests', true, INVITATIONS, ['Referral', 'button', 'R:Your Invitations']],
    ['no invitations', true, [REQUEST], ['Referral', 'R:Pending Requests', 'button']],
    ['no ref code', false, [REQUEST, ...INVITATIONS], ['R:Pending Requests', 'button', 'R:Your Invitations']],
  ])(
    'puts Create Invitation after the requests and above the invitations (%s)',
    async (_case, withCode, recommendations, expected) => {
      mockGetUser.mockResolvedValue(user(50));
      mockGetRef.mockResolvedValue(withCode ? REFERRAL : { ...REFERRAL, code: undefined });
      mockGetRecommendations.mockImplementation(async () => [...recommendations]);
      await renderPage();
      expect(order()).toEqual(expected);
      const create = screen.getByRole('button', { name: 'R:Create Invitation' });
      // 20 px below the group before it, the heading of the invitations 24 px below it.
      expect(create).toHaveClass('mt-5');
      expect(create).not.toHaveClass('mt-3');
      const invitations = screen.queryByRole('heading', { name: 'R:Your Invitations' });
      if (invitations) {
        expect(invitations).toHaveClass('mt-6');
        // The list of the invitations follows the button too.
        const list = invitations.nextElementSibling as HTMLElement;
        expect(create.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      } else {
        // Without invitations the button ends the page, as before.
        expect(create.nextElementSibling).toBeNull();
      }
    },
  );

  it.each([
    ['the user', () => mockGetUser.mockRejectedValue(new Error('offline'))],
    ['the ref data', () => mockGetRef.mockRejectedValue(new Error('offline'))],
    ['the recommendations', () => mockGetRecommendations.mockRejectedValue(new Error('offline'))],
  ])('shows a failed load of %s with Try again, never as no invitations', async (_what, fail) => {
    verified();
    fail();
    await renderPage();
    const failed = screen.getByTestId('wallet-referral-failed');
    expect(within(failed).getByRole('alert')).toHaveTextContent('DFX could not be reached');
    expect(screen.queryByRole('button', { name: 'R:Create Invitation' })).not.toBeInTheDocument();

    verified();
    await click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('heading', { name: 'R:Your Invitations' })).toBeInTheDocument();
  });

  it('shows the failure when the list does not load again after an action', async () => {
    verified();
    await renderPage();
    mockGetRecommendations.mockRejectedValueOnce(new Error('offline'));
    await click(screen.getByRole('button', { name: 'Confirm' }));
    expect(screen.getByTestId('wallet-referral-failed')).toBeInTheDocument();
  });

  it('ignores the answers of a load it no longer waits for', async () => {
    const first = deferred<typeof REFERRAL>();
    mockGetUser.mockResolvedValue(user(50));
    mockGetRef.mockReturnValueOnce(Promise.reject(new Error('offline'))).mockReturnValueOnce(first.promise);
    mockGetRecommendations.mockResolvedValue(INVITATIONS);
    const view = await renderPage();
    await click(screen.getByRole('button', { name: 'Try again' }));
    view.unmount();
    await act(async () => first.resolve(REFERRAL));

    // A failure that comes after the page was left changes nothing either.
    const late = deferred<typeof REFERRAL>();
    mockGetRef.mockReturnValueOnce(late.promise);
    const second = await renderPage();
    second.unmount();
    await act(async () => late.reject(new Error('offline')));
    expect(mockGetRef).toHaveBeenCalledTimes(3);
  });

  describe('Create Invitation', () => {
    it('asks for a name, checks an e-mail address like the account page and closes with the X', async () => {
      verified([]);
      await renderPage();
      await click(screen.getByRole('button', { name: 'R:Create Invitation' }));
      const dialog = sheet();
      expect(dialog).toHaveTextContent('R:Who would you like to invite?');
      // No Cancel at the bottom; the X closes it (CONTRIBUTING.md, "Navigation: the way back").
      expect(
        within(dialog)
          .getAllByRole('button')
          .map((button) => button.textContent || button.getAttribute('aria-label')),
      ).toEqual(['Close', 'R:Create Invitation']);
      const submit = within(dialog).getByRole('button', { name: 'R:Create Invitation' });
      expect(submit).toBeDisabled();
      const nameField = within(dialog).getByLabelText('Name');
      const mailField = within(dialog).getByLabelText('Email');
      expect(nameField).toHaveAttribute('placeholder', 'John Doe');
      expect(mailField).toHaveAttribute('placeholder', 'example@mail.com');
      // The fields of the wallet's other forms: a label of its own (not wrapping the field, so the field keeps the
      // regular weight), a 52 px field, no spell check, and for the address the e-mail keyboard without capitals.
      for (const field of [nameField, mailField]) {
        expect(field.closest('label')).toBeNull();
        expect(field).toHaveClass('h-[52px]', 'rounded-[12px]', 'px-4', 'text-base', 'font-normal', 'leading-[1.5]');
        expect(field).toHaveAttribute('spellcheck', 'false');
        expect(field).not.toHaveAttribute('aria-describedby');
      }
      expect(mailField).toHaveAttribute('type', 'email');
      expect(mailField).toHaveAttribute('inputmode', 'email');
      expect(mailField).toHaveAttribute('autocapitalize', 'none');
      expect(nameField).not.toHaveAttribute('inputmode');

      await type('Name', '');
      expect(within(sheet()).getByRole('alert')).toHaveTextContent(/^error:/);
      expect(within(sheet()).getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true');
      expect(within(sheet()).getByLabelText('Name')).toHaveAccessibleDescription(/^error:/);
      await type('Name', 'Erika Example');
      await type('Email', 'not-an-address');
      expect(within(sheet()).getByRole('alert')).toHaveTextContent(/^error:/);
      expect(within(sheet()).getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
      expect(within(sheet()).getByLabelText('Email')).toHaveAccessibleDescription(/^error:/);
      expect(within(sheet()).getByRole('button', { name: 'R:Create Invitation' })).toBeDisabled();
      await type('Email', 'erika@example.com');
      expect(within(sheet()).queryByRole('alert')).not.toBeInTheDocument();
      expect(within(sheet()).getByRole('button', { name: 'R:Create Invitation' })).toBeEnabled();

      await click(within(sheet()).getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(mockCreateRecommendation).not.toHaveBeenCalled();

      // Opened again, the form starts empty.
      await click(screen.getByRole('button', { name: 'R:Create Invitation' }));
      expect(within(sheet()).getByLabelText('Name')).toHaveValue('');
    });

    it('creates an invitation without an e-mail address, closes and loads the list again', async () => {
      verified([]);
      await renderPage();
      await click(screen.getByRole('button', { name: 'R:Create Invitation' }));
      await type('Name', 'Erika Example');
      const answer = deferred<Recommendation>();
      mockCreateRecommendation.mockReturnValueOnce(answer.promise);
      mockGetRecommendations.mockResolvedValue([INVITATIONS[0]]);
      await click(within(sheet()).getByRole('button', { name: 'R:Create Invitation' }));
      await waitFor(() => expect(mockCreateRecommendation).toHaveBeenCalledWith({ recommendedAlias: 'Erika Example' }));
      // The busy button keeps its label and its name, without a spinner.
      const busy = within(sheet()).getByRole('button', { name: 'R:Create Invitation' });
      expect(busy).toHaveAttribute('aria-busy', 'true');
      expect(busy).toBeDisabled();
      expect(busy).toHaveTextContent('R:Create Invitation');
      expect(within(sheet()).queryByTestId('spinner')).not.toBeInTheDocument();
      expect(within(sheet()).getByRole('button', { name: 'Close' })).toBeDisabled();

      await act(async () => answer.resolve(INVITATIONS[0]));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Erika Example/ })).toBeInTheDocument();
      // The focus is back on the button that opened the sheet (a click in the test does not focus it).
      expect(screen.getByRole('button', { name: 'R:Create Invitation' })).toHaveFocus();
    });

    it('stays open while the invitation is created, so a later refusal shows in the sheet', async () => {
      verified([]);
      await renderPage();
      await click(screen.getByRole('button', { name: 'R:Create Invitation' }));
      await type('Name', 'Erika Example');
      const answer = deferred<Recommendation>();
      mockCreateRecommendation.mockReturnValueOnce(answer.promise);
      await click(within(sheet()).getByRole('button', { name: 'R:Create Invitation' }));
      await waitFor(() => expect(mockCreateRecommendation).toHaveBeenCalledTimes(1));

      // Neither Escape nor a tap beside the sheet closes it while the DFX API works.
      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(sheet()).toBeInTheDocument();
      const backdrop = sheet().parentElement as HTMLElement;
      await act(async () => {
        fireEvent.mouseDown(backdrop);
      });
      expect(sheet()).toBeInTheDocument();

      await act(async () => answer.reject({ statusCode: 400, message: 'Something new' }));
      expect(within(sheet()).getByRole('alert')).toHaveTextContent('Something new');
      // Once the answer is in, Escape closes the sheet again.
      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('sends an e-mail address that was given', async () => {
      verified([]);
      await renderPage();
      await click(screen.getByRole('button', { name: 'R:Create Invitation' }));
      await type('Name', 'Erika Example');
      await type('Email', 'erika@example.com');
      await click(within(sheet()).getByRole('button', { name: 'R:Create Invitation' }));
      await waitFor(() =>
        expect(mockCreateRecommendation).toHaveBeenCalledWith({
          recommendedAlias: 'Erika Example',
          recommendedMail: 'erika@example.com',
        }),
      );
    });

    it.each(Object.entries(RECOMMENDATION_ERRORS))(
      'shows the refusal "%s" of the DFX API translated, without checking the rule itself',
      async (message, sentence) => {
        verified([]);
        await renderPage();
        await click(screen.getByRole('button', { name: 'R:Create Invitation' }));
        await type('Name', 'Erika Example');
        mockCreateRecommendation.mockRejectedValueOnce({ statusCode: 400, message });
        await click(within(sheet()).getByRole('button', { name: 'R:Create Invitation' }));
        expect(within(sheet()).getByRole('alert')).toHaveTextContent(`R:${sentence}`);
        expect(mockGetRecommendations).toHaveBeenCalledTimes(1);
      },
    );

    it('shows an unknown refusal as the DFX API sent it and clears it when the sheet opens again', async () => {
      verified([]);
      await renderPage();
      await click(screen.getByRole('button', { name: 'R:Create Invitation' }));
      await type('Name', 'Erika Example');
      mockCreateRecommendation.mockRejectedValueOnce({ statusCode: 400, message: 'Something new' });
      await click(within(sheet()).getByRole('button', { name: 'R:Create Invitation' }));
      expect(within(sheet()).getByRole('alert')).toHaveTextContent('Something new');

      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await click(screen.getByRole('button', { name: 'R:Create Invitation' }));
      expect(within(sheet()).queryByRole('alert')).not.toBeInTheDocument();
    });

    it('does not show the error of a request action in the sheet', async () => {
      verified();
      await renderPage();
      mockConfirmRecommendation.mockRejectedValueOnce({ message: 'Something new' });
      await click(screen.getByRole('button', { name: 'Confirm' }));
      await click(screen.getByRole('button', { name: 'R:Create Invitation' }));
      expect(within(sheet()).queryByRole('alert')).not.toBeInTheDocument();
    });

    it('cannot be opened while a request action runs, and a refusal that ends later stays out of the sheet', async () => {
      verified();
      await renderPage();
      const confirmAnswer = deferred<void>();
      mockConfirmRecommendation.mockReturnValueOnce(confirmAnswer.promise);
      await click(screen.getByRole('button', { name: 'Confirm' }));
      const create = screen.getByRole('button', { name: 'R:Create Invitation' });
      expect(create).toBeDisabled();
      await click(create);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await act(async () => confirmAnswer.reject({ message: 'Missing KYC' }));
      expect(create).toBeEnabled();
      await click(create);
      expect(within(sheet()).queryByRole('alert')).not.toBeInTheDocument();

      // A refusal of a request action that arrives while the sheet is open stays at its request.
      const late = deferred<void>();
      mockConfirmRecommendation.mockReturnValueOnce(late.promise);
      await click(
        within(screen.getByRole('region', { name: 'Mira Beispiel' })).getByRole('button', { name: 'Confirm' }),
      );
      await act(async () => late.reject({ message: 'Missing KYC' }));
      expect(within(sheet()).queryByRole('alert')).not.toBeInTheDocument();
    });
  });
});

describe('the referral page in the glass design', () => {
  const leave = jest.fn();
  const title = () => screen.getByRole('heading', { level: 1 });
  const back = () => screen.getByRole('button', { name: 'Back' });
  const invite = () => screen.getByRole('button', { name: 'R:Create Invitation' });
  const renderGlass = async () => {
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyWalletPage title="Recommendations" onBack={leave}>
          <WalletReferral />
        </PasskeyWalletPage>
      </GlassDesignContext.Provider>,
    );
    await act(async () => undefined);
  };

  // The page of the glass design has its own margins.
  it('adds no margin of its own, with a code or without', async () => {
    mockGetUser.mockResolvedValue(user(30));
    mockGetRef.mockResolvedValue({ ...REFERRAL, code: undefined });
    await renderGlass();
    expect(screen.getByTestId('wallet-referral-not-verified').parentElement).not.toHaveClass('px-4');
    cleanup();
    mockGetRef.mockResolvedValue(REFERRAL);
    await renderGlass();
    expect(screen.getByTestId('wallet-referral')).not.toHaveClass('px-4');
    cleanup();
    mockGetUser.mockRejectedValue(new Error('offline'));
    await renderGlass();
    expect(screen.getByTestId('wallet-referral-failed')).not.toHaveClass('px-4');
  });

  it('rejects a request with the gray button of a white card', async () => {
    verified();
    await renderGlass();
    const request = screen.getByRole('region', { name: 'Mira Beispiel' });
    expect(within(request).getByRole('button', { name: 'Reject' })).toHaveClass('passkey-step-button');
    expect(within(request).getByRole('button', { name: 'Confirm' })).not.toHaveClass('passkey-step-button');
  });

  it('marks the e-mail of an invitation as optional', async () => {
    mockGetUser.mockResolvedValue(user(50));
    mockGetRef.mockResolvedValue(REFERRAL);
    mockGetRecommendations.mockResolvedValue([]);
    await renderGlass();
    await click(invite());
    expect(screen.getByLabelText('Email (optional)')).toBeInTheDocument();
  });

  it('invites on a page of its own, and Back returns to the recommendations', async () => {
    verified();
    await renderGlass();
    await click(invite());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wallet-referral')).not.toBeInTheDocument();
    expect(title()).toHaveTextContent('R:Create Invitation');
    expect(title()).toHaveFocus();
    expect(invite().parentElement).toHaveClass('passkey-step-actions', 'passkey-step-foot');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Erika Example' } });
    await click(back());
    expect(leave).not.toHaveBeenCalled();
    expect(title()).toHaveTextContent('Recommendations');
    expect(screen.getByTestId('wallet-referral')).toBeInTheDocument();
    // What was typed is gone, and Back leaves the page again.
    await click(invite());
    expect(screen.getByLabelText('Name')).toHaveValue('');
    await click(back());
    await click(back());
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('holds the page while DFX creates the invitation, then shows the recommendations', async () => {
    verified();
    const created = deferred<Recommendation>();
    mockCreateRecommendation.mockReturnValue(created.promise);
    await renderGlass();
    await click(invite());
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Erika Example' } });
    });
    await click(invite());
    expect(back()).toBeDisabled();
    expect(invite()).toBeDisabled();
    await act(async () => created.resolve(recommendation({ id: 11 })));
    expect(title()).toHaveTextContent('Recommendations');
    expect(back()).toBeEnabled();
  });
});
