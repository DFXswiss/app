// The invitations and requests of the account page (/account). Invented people, e-mail addresses under example.com and
// the default code 000-000 only.
import type { JSX, ReactNode } from 'react';

process.env.REACT_APP_PUBLIC_URL = 'https://app.example';

const mockGetRecommendations = jest.fn();
const mockCreateRecommendation = jest.fn();
const mockConfirmRecommendation = jest.fn();
const mockRejectRecommendation = jest.fn();
const mockCopy = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useRecommendation: () => ({
    getRecommendations: mockGetRecommendations,
    createRecommendation: mockCreateRecommendation,
    confirmRecommendation: mockConfirmRecommendation,
    rejectRecommendation: mockRejectRecommendation,
  }),
}));

interface MockItem {
  label: string;
  text: string;
  onClick?: () => void;
}

jest.mock('@dfx.swiss/react-components', () => ({
  ...jest.requireActual('@dfx.swiss/react-components'),
  StyledDataTableExpandableRow: ({
    label,
    expansionItems,
    children,
  }: {
    label: string;
    expansionItems: MockItem[];
    children: ReactNode;
  }) => (
    <section aria-label={label}>
      {children}
      {expansionItems.map((item) => (
        <button key={item.label} type="button" onClick={item.onClick}>{`${item.label}: ${item.text}`}</button>
      ))}
    </section>
  ),
}));

jest.mock('copy-to-clipboard', () => ({ __esModule: true, default: (text: string) => mockCopy(text) }));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p role="alert">{message}</p>,
}));
jest.mock('src/components/modal', () => ({
  Modal: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) =>
    isOpen ? <div role="dialog">{children}</div> : null,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, key: string) => key,
    translateError: (key: string) => key,
  }),
}));
jest.mock('src/contexts/window.context', () => ({ useWindowContext: () => ({ width: 1280 }) }));

import { Recommendation, RecommendationMethod, RecommendationStatus, RecommendationType } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { RecommendationsSection } from '../components/account/recommendations-section';
import { formatSwissDate } from '../util/utils';

const REQUEST: Recommendation = {
  id: 3,
  status: RecommendationStatus.PENDING,
  type: RecommendationType.REQUEST,
  method: RecommendationMethod.MAIL,
  name: 'Alice Example',
  mail: 'alice@example.com',
};

const INVITATION: Recommendation = {
  id: 1,
  code: '000-000',
  status: RecommendationStatus.CREATED,
  type: RecommendationType.INVITATION,
  method: RecommendationMethod.RECOMMENDATION_CODE,
  name: 'Bob Example',
  mail: 'bob@example.com',
  expirationDate: new Date('2027-01-31T00:00:00Z'),
};

// an invitation by e-mail alone: the API sends neither a code nor an expiry date
const BARE_INVITATION: Recommendation = {
  id: 2,
  status: RecommendationStatus.COMPLETED,
  type: RecommendationType.INVITATION,
  method: RecommendationMethod.MAIL,
};

function Section(): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  return <RecommendationsSection showRecommendationModal={isOpen} setShowRecommendationModal={setIsOpen} />;
}

async function renderSection(): Promise<void> {
  // inside act, so that the answer of the list is drawn before the test goes on, also on a busy machine
  await act(async () => {
    render(<Section />);
  });
  expect(mockGetRecommendations).toHaveBeenCalledTimes(1);
}

describe('RecommendationsSection', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockGetRecommendations.mockImplementation(async () => [INVITATION, BARE_INVITATION, REQUEST]);
  });

  it('lists the invitations, newest first, each with what the API sent of it', async () => {
    await renderSection();

    const rows = screen.getAllByRole('region');
    expect(rows).toHaveLength(1);
    const invitation = screen.getByRole('region', { name: 'Bob Example' });
    expect(within(invitation).getByText('Created')).toBeInTheDocument();
    expect(within(invitation).getByText('Email: bob@example.com')).toBeInTheDocument();
    expect(
      within(invitation).getByText(`Expiry date: ${formatSwissDate(INVITATION.expirationDate as Date)}`),
    ).toBeInTheDocument();

    const bare = screen.getByText('Completed').closest('section') as HTMLElement;
    expect(within(bare).queryAllByRole('button')).toHaveLength(0);
    expect(bare.compareDocumentPosition(invitation)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('shows only the button until the list is there, then its rows', async () => {
    let answer: (list: Recommendation[]) => void = () => undefined;
    mockGetRecommendations.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await renderSection();
    expect(screen.getAllByRole('button')).toEqual([screen.getByRole('button', { name: 'Create Invitation' })]);

    await act(async () => answer([INVITATION, REQUEST]));
    expect(screen.getByRole('region', { name: 'Bob Example' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled();
    expect(mockGetRecommendations).toHaveBeenCalledTimes(1);
  });

  it('copies the code and the link of an invitation', async () => {
    await renderSection();

    fireEvent.click(screen.getByText('Code: 000-000'));
    expect(mockCopy).toHaveBeenLastCalledWith('000-000');

    fireEvent.click(screen.getByText(/^Link: /));
    expect(mockCopy).toHaveBeenLastCalledWith('https://app.example/login?recommendation-code=000-000');
  });

  it.each([
    ['Confirm', mockConfirmRecommendation, mockRejectRecommendation],
    ['Reject', mockRejectRecommendation, mockConfirmRecommendation],
  ])('%s sends the id of the request and loads the list again', async (label, called, other) => {
    called.mockResolvedValue(undefined);
    await renderSection();
    expect(screen.getByText('Alice Example (alice@example.com)')).toBeInTheDocument();
    mockGetRecommendations.mockResolvedValue([]);

    fireEvent.click(screen.getByRole('button', { name: label }));

    await waitFor(() => expect(screen.queryByText('Alice Example (alice@example.com)')).not.toBeInTheDocument());
    expect(called).toHaveBeenCalledWith(REQUEST.id);
    expect(other).not.toHaveBeenCalled();
  });

  it.each([
    [{ statusCode: 409, message: 'Recommendation is already confirmed' }, 'Recommendation is already confirmed'],
    [{ statusCode: 500 }, 'Unknown error'],
  ])('shows the refusal %j of a confirmation and keeps the request', async (error, message) => {
    mockConfirmRecommendation.mockRejectedValue(error);
    await renderSection();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled();
  });

  it('shows only the button when the list does not load', async () => {
    mockGetRecommendations.mockRejectedValue({ statusCode: 500 });
    await renderSection();

    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Create Invitation' })).toBeInTheDocument();
  });

  describe('the invitation form', () => {
    async function openForm(): Promise<HTMLElement> {
      await renderSection();
      fireEvent.click(screen.getByRole('button', { name: 'Create Invitation' }));
      return screen.getByRole('dialog');
    }

    async function send(dialog: HTMLElement): Promise<void> {
      fireEvent.change(within(dialog).getByPlaceholderText('John Doe'), { target: { value: 'Carol Example' } });
      fireEvent.change(within(dialog).getByPlaceholderText('example@mail.com'), {
        target: { value: 'carol@example.com' },
      });
      const submit = within(dialog).getByRole('button', { name: 'Create Invitation' });
      await waitFor(() => expect(submit).toBeEnabled());
      fireEvent.click(submit);
    }

    it('creates an invitation, closes and loads the list again', async () => {
      mockCreateRecommendation.mockResolvedValue(INVITATION);
      const dialog = await openForm();

      await send(dialog);

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(mockCreateRecommendation).toHaveBeenCalledWith({
        recommendedAlias: 'Carol Example',
        recommendedMail: 'carol@example.com',
      });
      await waitFor(() => expect(mockGetRecommendations.mock.calls.length).toBeGreaterThan(1));
    });

    it.each([
      [{ statusCode: 400, message: 'Account is not verified' }, 'Account is not verified'],
      [{ statusCode: 500 }, 'Unknown error'],
    ])('stays open and shows the refusal %j', async (error, message) => {
      mockCreateRecommendation.mockRejectedValue(error);
      const dialog = await openForm();

      await send(dialog);

      expect(await within(dialog).findByRole('alert')).toHaveTextContent(message);
    });

    it('closes on cancel without a request', async () => {
      const dialog = await openForm();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(mockCreateRecommendation).not.toHaveBeenCalled();
    });
  });
});

describe('RecommendationsSection after a failed answer that can pass', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('asks for the list again and shows its rows', async () => {
    mockGetRecommendations
      .mockRejectedValueOnce({ statusCode: 503 })
      .mockImplementation(async () => [INVITATION, BARE_INVITATION, REQUEST]);
    await renderSection();

    expect(await screen.findByRole('region', { name: 'Bob Example' }, { timeout: 3000 })).toBeInTheDocument();
    expect(mockGetRecommendations).toHaveBeenCalledTimes(2);
  });
});
