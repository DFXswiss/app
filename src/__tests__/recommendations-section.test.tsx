// The recommendations of the account page (/account): it shares its loading, actions and links with the referral page
// of the passkey wallet (recommendation-list.hook.ts, referral-link.ts); its look and behaviour stay as they were.
// Invented people, e-mail addresses under example.com and the default code 000-000 only.
process.env.REACT_APP_PUBLIC_URL = 'https://app.example';

const mockGetRecommendations = jest.fn();
const mockCreateRecommendation = jest.fn();
const mockConfirmRecommendation = jest.fn();
const mockRejectRecommendation = jest.fn();
const mockCopy = jest.fn();

jest.mock('../hooks/recommendation.hook', () => ({
  __esModule: true,
  default: () => ({
    getRecommendations: mockGetRecommendations,
    createRecommendation: mockCreateRecommendation,
    confirmRecommendation: mockConfirmRecommendation,
    rejectRecommendation: mockRejectRecommendation,
  }),
}));
jest.mock('copy-to-clipboard', () => ({ __esModule: true, default: (text: string) => mockCopy(text) }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, key: string) => key,
    translateError: (key: string) => `error:${key}`,
  }),
}));
jest.mock('src/contexts/window.context', () => ({ useWindowContext: () => ({ width: 1000 }) }));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p role="alert">{message}</p>,
}));
jest.mock('src/components/modal', () => ({
  Modal: ({ isOpen, onClose, children }: { isOpen: boolean; onClose: () => void; children: React.ReactNode }) =>
    isOpen ? (
      <div role="dialog">
        <button type="button" onClick={onClose}>
          X
        </button>
        {children}
      </div>
    ) : null,
}));
// The component library in stand-ins that keep what the section hands them: labels, rows, items and the form.
jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useController } = require('react-hook-form');
  const FormContext = React.createContext(undefined);
  return {
    AlignContent: { RIGHT: 'right' },
    StyledButtonColor: { WHITE: 'white', GRAY_OUTLINE: 'gray', RED: 'red', BLUE: 'blue', STURDY_WHITE: 'sturdy' },
    StyledButtonWidth: { MIN: 'min', FULL: 'full' },
    StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    StyledButton: (props: { label: string; onClick: () => void; disabled?: boolean; isLoading?: boolean }) => (
      <button type="button" onClick={props.onClick} disabled={props.disabled} data-loading={String(!!props.isLoading)}>
        {props.label}
      </button>
    ),
    StyledDataTable: ({ label, children }: { label: string; children: React.ReactNode }) => (
      <section aria-label={label}>{children}</section>
    ),
    StyledDataTableRow: ({ label, children }: { label: string; children: React.ReactNode }) => (
      <div data-testid="row">
        <span>{label}</span>
        {children}
      </div>
    ),
    StyledDataTableExpandableRow: ({
      label,
      expansionItems,
      children,
    }: {
      label: string;
      expansionItems: { label: string; text: string; onClick?: () => void }[];
      children: React.ReactNode;
    }) => (
      <div data-testid="invitation">
        <span>{label}</span>
        {children}
        <ul>
          {expansionItems.map((item) => (
            <li key={item.label}>
              {item.label}: {item.text}
              {item.onClick && (
                <button type="button" onClick={item.onClick}>
                  {`copy ${item.label}`}
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    ),
    Form: ({
      control,
      rules,
      errors,
      translate,
      children,
    }: {
      control: unknown;
      rules: Record<string, unknown>;
      errors: Record<string, { message?: string }>;
      translate: (key: string) => string;
      children: React.ReactNode;
    }) => <FormContext.Provider value={{ control, rules, errors, translate }}>{children}</FormContext.Provider>,
    StyledInput: ({ name, label }: { name: string; label: string }) => {
      const form = React.useContext(FormContext);
      const { field } = useController({ name, control: form.control, rules: form.rules[name] });
      return (
        <>
          <label>
            {label}
            <input {...field} value={field.value ?? ''} />
          </label>
          {form.errors[name] && <span>{form.translate(form.errors[name].message)}</span>}
        </>
      );
    },
  };
});

import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { RecommendationsSection } from '../components/account/recommendations-section';
import { RecommendationMethod, RecommendationStatus, RecommendationType } from '../dto/recommendation.dto';
import { useRecommendationList } from '../hooks/recommendation-list.hook';
import { invitationLink } from '../util/referral-link';
import { formatSwissDate } from '../util/utils';

const EXPIRY = new Date('2027-01-31T00:00:00Z');
const REQUEST = {
  id: 9,
  type: RecommendationType.REQUEST,
  status: RecommendationStatus.PENDING,
  method: RecommendationMethod.MAIL,
  name: 'Mira Beispiel',
  mail: 'mira@example.com',
  expirationDate: EXPIRY,
};
const INVITATION = {
  id: 3,
  type: RecommendationType.INVITATION,
  status: RecommendationStatus.CREATED,
  method: RecommendationMethod.RECOMMENDATION_CODE,
  name: 'Erika Example',
  mail: 'erika@example.com',
  code: '000-000',
  expirationDate: EXPIRY,
};
const BARE = {
  id: 4,
  type: RecommendationType.INVITATION,
  status: RecommendationStatus.EXPIRED,
  method: RecommendationMethod.RECOMMENDATION_CODE,
  expirationDate: undefined,
};

function Account(): JSX.Element {
  const [show, setShow] = useState(false);
  return <RecommendationsSection showRecommendationModal={show} setShowRecommendationModal={setShow} />;
}

async function renderSection(): Promise<void> {
  render(<Account />);
  await act(async () => undefined);
}

async function click(name: string, root: HTMLElement = document.body): Promise<void> {
  await act(async () => {
    fireEvent.click(within(root).getByRole('button', { name }));
  });
}

async function type(label: string, value: string): Promise<void> {
  const field = within(screen.getByRole('dialog')).getByLabelText(label);
  await act(async () => {
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  mockGetRecommendations.mockResolvedValue([BARE, REQUEST, INVITATION]);
  mockConfirmRecommendation.mockResolvedValue(undefined);
  mockRejectRecommendation.mockResolvedValue(undefined);
  mockCreateRecommendation.mockResolvedValue(INVITATION);
});

describe('RecommendationsSection of the account page', () => {
  it('lists the pending requests and the invitations newest first with their items', async () => {
    await renderSection();
    const requests = screen.getByRole('region', { name: 'Pending Requests' });
    expect(requests).toHaveTextContent('Mira Beispiel (mira@example.com)');
    const invitations = within(screen.getByRole('region', { name: 'Your Invitations' })).getAllByTestId('invitation');
    expect(invitations.map((row) => row.firstChild?.textContent)).toEqual(['', 'Erika Example']);
    expect(invitations[0]).toHaveTextContent('Expired');
    expect(within(invitations[0]).queryByRole('listitem')).not.toBeInTheDocument();
    const items = within(invitations[1])
      .getAllByRole('listitem')
      .map((item) => item.firstChild?.textContent);
    expect(items).toEqual(['Email', 'Code', 'Link', 'Expiry date']);
    expect(invitations[1]).toHaveTextContent(formatSwissDate(EXPIRY));
    await click('copy Code', invitations[1]);
    expect(mockCopy).toHaveBeenLastCalledWith('000-000');
    await click('copy Link', invitations[1]);
    expect(mockCopy).toHaveBeenLastCalledWith(invitationLink('000-000'));
    expect(screen.getByRole('button', { name: 'Create Invitation' })).toBeInTheDocument();
  });

  it('shows nothing but the button when the list does not load, and no error', async () => {
    mockGetRecommendations.mockRejectedValue(new Error('offline'));
    await renderSection();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create Invitation' })).toBeInTheDocument();
  });

  it('confirms and rejects a request, holds its buttons meanwhile and loads the list again', async () => {
    await renderSection();
    let finish: () => void = () => undefined;
    mockConfirmRecommendation.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    await click('Confirm');
    expect(mockConfirmRecommendation).toHaveBeenCalledWith(REQUEST);
    expect(screen.getByRole('button', { name: 'Confirm' })).toHaveAttribute('data-loading', 'true');
    expect(screen.getByRole('button', { name: 'Reject' })).toHaveAttribute('data-loading', 'false');
    expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
    await act(async () => finish());
    expect(mockGetRecommendations).toHaveBeenCalledTimes(2);

    await click('Reject');
    expect(mockRejectRecommendation).toHaveBeenCalledWith(REQUEST);
    expect(mockGetRecommendations).toHaveBeenCalledTimes(3);
  });

  it('shows a refused action as the API sent it, or Unknown error without a message', async () => {
    await renderSection();
    mockRejectRecommendation.mockRejectedValueOnce({ message: 'Missing KYC' });
    await click('Reject');
    expect(screen.getByRole('alert')).toHaveTextContent('Missing KYC');
    mockConfirmRecommendation.mockRejectedValueOnce({});
    await click('Confirm');
    expect(screen.getByRole('alert')).toHaveTextContent('Unknown error');
  });

  it('creates an invitation in the dialog, closes it and loads the list again', async () => {
    await renderSection();
    await click('Create Invitation');
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Who would you like to invite?');
    await type('Name', 'Erika Example');
    await type('Email', 'not-an-address');
    expect(dialog).toHaveTextContent(/error:/);
    await type('Email', 'erika@example.com');
    await click('Create Invitation', dialog);
    expect(mockCreateRecommendation).toHaveBeenCalledWith({
      recommendedAlias: 'Erika Example',
      recommendedMail: 'erika@example.com',
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockGetRecommendations).toHaveBeenCalledTimes(2);
  });

  it('keeps the dialog with the refusal, and Cancel closes it with an empty form', async () => {
    await renderSection();
    await click('Create Invitation');
    await type('Name', 'Erika Example');
    mockCreateRecommendation.mockRejectedValueOnce({ message: 'Trade history required' });
    await click('Create Invitation', screen.getByRole('dialog'));
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent('Trade history required');
    // The refusal of the invitation shows in the dialog only, not once more among the requests behind it.
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    await click('Cancel', screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await click('Create Invitation');
    expect(within(screen.getByRole('dialog')).getByLabelText('Name')).toHaveValue('');
  });

  it('holds every request and Create Invitation while one request is confirmed', async () => {
    const OTHER = { ...REQUEST, id: 11, name: 'Lena Muster', mail: 'lena@example.com' };
    mockGetRecommendations.mockResolvedValue([REQUEST, OTHER]);
    await renderSection();
    let finish: () => void = () => undefined;
    mockConfirmRecommendation.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    const rows = screen.getAllByTestId('row');
    const first = rows.find((row) => row.textContent?.includes('Mira Beispiel')) as HTMLElement;
    const second = rows.find((row) => row.textContent?.includes('Lena Muster')) as HTMLElement;
    await click('Confirm', second);
    expect(mockConfirmRecommendation).toHaveBeenCalledWith(OTHER);
    for (const row of [first, second]) {
      expect(within(row).getByRole('button', { name: 'Confirm' })).toBeDisabled();
      expect(within(row).getByRole('button', { name: 'Reject' })).toBeDisabled();
    }
    expect(within(second).getByRole('button', { name: 'Confirm' })).toHaveAttribute('data-loading', 'true');
    expect(screen.getByRole('button', { name: 'Create Invitation' })).toBeDisabled();
    await act(async () => finish());
    expect(within(first).getByRole('button', { name: 'Confirm' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Create Invitation' })).toBeEnabled();
    expect(mockConfirmRecommendation).toHaveBeenCalledTimes(1);
  });

  it('never shows a refused confirm in the dialog of a new invitation', async () => {
    await renderSection();
    await click('Create Invitation');
    await type('Name', 'Erika Example');
    // A confirm that the API refuses while the dialog is open stays out of the dialog.
    mockConfirmRecommendation.mockRejectedValueOnce({ message: 'Missing KYC' });
    await click('Confirm', screen.getByRole('region', { name: 'Pending Requests' }));
    expect(within(screen.getByRole('dialog')).queryByRole('alert')).not.toBeInTheDocument();
    mockCreateRecommendation.mockRejectedValueOnce({ message: 'Trade history required' });
    await click('Create Invitation', screen.getByRole('dialog'));
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent('Trade history required');
  });
});

describe('useRecommendationList', () => {
  it('takes no second confirm or reject while one runs', async () => {
    const { result } = renderHook(() => useRecommendationList());
    let finish: () => void = () => undefined;
    mockConfirmRecommendation.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    let first: Promise<void> = Promise.resolve();
    await act(async () => {
      first = result.current.act(REQUEST, true);
      await result.current.act(REQUEST, false);
    });
    expect(mockRejectRecommendation).not.toHaveBeenCalled();
    expect(result.current.processingId).toBe(REQUEST.id);
    await act(async () => {
      finish();
      await first;
    });
    expect(result.current.processingId).toBeUndefined();
    await act(async () => result.current.act(REQUEST, false));
    expect(mockRejectRecommendation).toHaveBeenCalledWith(REQUEST);
  });
});
