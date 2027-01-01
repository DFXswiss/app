import React from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { KycStatus, KycStatusTable, useKycStepIcon } from '../components/kyc-status';

// The KYC status of the account screen and the KYC overview. Whether a completed KYC offers the limit request is the
// API's requestLimitIncrease of the session's account (useKycHelper().canRequestLimitIncrease, also in the fallback
// without KYC info), never the KYC level.

const mockNavigate = jest.fn();
const mockGetKycInfo = jest.fn();
const mockReloadUser = jest.fn();
const mockUserContext: {
  user?: { kyc: { level: number; hash?: string }; tradingLimit: unknown };
  reloadUser: jest.Mock;
} = { reloadUser: mockReloadUser };
const mockKycHelper = { canRequestLimitIncrease: false };

// The SDK ships ES modules that Jest does not transform, so its enums and isStepDone are mirrored here.
jest.mock('@dfx.swiss/react', () => ({
  KycStepStatus: {
    NOT_STARTED: 'NotStarted',
    IN_PROGRESS: 'InProgress',
    IN_REVIEW: 'InReview',
    COMPLETED: 'Completed',
    FAILED: 'Failed',
    OUTDATED: 'Outdated',
    DATA_REQUESTED: 'DataRequested',
    ON_HOLD: 'OnHold',
  },
  // as in the SDK, a step in review or on hold counts as done
  isStepDone: (step: { status: string }) => ['Completed', 'InReview', 'OnHold'].includes(step.status),
  useKyc: () => ({ getKycInfo: mockGetKycInfo }),
  useUserContext: () => mockUserContext,
}));
jest.mock('@dfx.swiss/react-components', () => ({
  AlignContent: { RIGHT: 'right' },
  IconSize: { XS: 'xs', MD: 'md' },
  IconVariant: {
    CHECKBOX_EMPTY: 'checkbox-empty',
    EDIT: 'edit',
    REVIEW: 'review',
    CHECKBOX_CHECKED: 'checkbox-checked',
    CLOSE: 'close',
    REPEAT: 'repeat',
    HELP: 'help',
    ARROW_UP: 'arrow-up',
  },
  StyledButtonWidth: { FULL: 'full' },
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button onClick={onClick}>{label}</button>
  ),
  StyledDataTable: ({ label, children }: { label?: string; children: React.ReactNode }) => (
    <div data-testid="table" data-label={label ?? ''}>
      {children}
    </div>
  ),
  StyledDataTableExpandableRow: ({
    label,
    expansionItems,
    children,
  }: {
    label: string;
    expansionItems: { label: string; text: string; icon?: string }[];
    children: React.ReactNode;
  }) => (
    <div data-testid="row" data-label={label}>
      {children}
      {expansionItems.map((item) => (
        <span key={item.label} data-testid="step" data-icon={item.icon ?? ''}>{`${item.label}: ${item.text}`}</span>
      ))}
    </div>
  ),
  StyledDataTableRow: ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div data-testid="row" data-label={label}>
      {children}
    </div>
  ),
  StyledIconButton: ({ onClick, isLoading }: { onClick: () => void; isLoading?: boolean }) => (
    <button aria-label="Increase limit" data-loading={Boolean(isLoading)} onClick={onClick} />
  ),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../hooks/kyc-helper.hook', () => ({
  useKycHelper: () => ({
    levelToString: (level: number) => `Level ${level}`,
    limitToString: ({ limit }: { limit: number }) => `${limit} CHF`,
    nameToString: (name: string) => name,
    typeToString: (type: string) => type,
    canRequestLimitIncrease: mockKycHelper.canRequestLimitIncrease,
  }),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

const LIMIT_REQUEST = { pathname: '/support/issue', search: '?issue-type=LimitRequest' };

function step(name: string, status: string, type?: string) {
  return { name, status, type };
}

function info(kycSteps: ReturnType<typeof step>[], kycLevel = 10) {
  return { kycLevel, kycSteps, tradingLimit: { limit: 500 } } as never;
}

async function renderStatus(showStartButton?: boolean) {
  const view = render(<KycStatus showStartButton={showStartButton} />);
  await act(async () => undefined);
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockKycHelper.canRequestLimitIncrease = false;
  mockUserContext.user = { kyc: { level: 10, hash: 'HASH' }, tradingLimit: { limit: 100 } };
});

describe('useKycStepIcon', () => {
  it.each([
    ['NotStarted', 'checkbox-empty', 'Not started', 'md'],
    ['InProgress', 'edit', 'In progress', 'md'],
    ['InReview', 'review', 'In review', 'xs'],
    ['Completed', 'checkbox-checked', 'Completed', 'md'],
    ['Failed', 'close', 'Failed', 'md'],
    ['Outdated', 'repeat', 'Outdated', 'md'],
    ['DataRequested', 'help', 'Data requested', 'md'],
    ['OnHold', 'checkbox-empty', '', 'md'],
  ])('maps the status %s to its icon, label and size', (status, icon, label, size) => {
    const { result } = renderHook(() => useKycStepIcon());
    expect(result.current(step('Ident', status) as never)).toEqual({ icon, label, size });
  });
});

describe('KycStatusTable', () => {
  it('names every step with its status icon and type', () => {
    render(
      <KycStatusTable
        kycInfo={info([
          step('ContactData', 'NotStarted'),
          step('PersonalData', 'InProgress'),
          step('Ident', 'InReview', 'Video'),
          step('FinancialData', 'Completed'),
          step('Recommendation', 'Failed'),
          step('NationalityData', 'Outdated'),
          step('AdditionalDocuments', 'DataRequested'),
          step('DfxApproval', 'OnHold'),
          step('TaxResidence', 'Unknown'),
        ])}
        tradingLimit={{ limit: 500 } as never}
      />,
    );

    expect(screen.getAllByTestId('step').map((s) => [s.textContent, s.getAttribute('data-icon')])).toEqual([
      ['ContactData: Not started', 'checkbox-empty'],
      ['PersonalData: In progress', 'edit'],
      ['Ident (Video): In review', 'review'],
      ['FinancialData: Completed', 'checkbox-checked'],
      ['Recommendation: Failed', 'close'],
      ['NationalityData: Outdated', 'repeat'],
      ['AdditionalDocuments: Data requested', 'help'],
      // on hold shows no label, and a status the app does not know neither label nor icon
      ['DfxApproval: ', 'checkbox-empty'],
      ['TaxResidence: ', ''],
    ]);
    expect(screen.getByTestId('table')).toHaveAttribute('data-label', 'KYC');
    expect(screen.getByText('Level 10')).toBeInTheDocument();
    expect(screen.getByText('500 CHF')).toBeInTheDocument();
  });

  it('shows no steps and no label where none are asked for', () => {
    render(<KycStatusTable kycInfo={info([])} tradingLimit={{ limit: 500 } as never} showLabel={false} />);

    expect(screen.queryByTestId('step')).not.toBeInTheDocument();
    expect(screen.getByTestId('table')).toHaveAttribute('data-label', '');
  });

  it('shows the limit button exactly when the caller passes its action, whatever the level', () => {
    const onLimitIncrease = jest.fn();
    const { rerender } = render(
      <KycStatusTable kycInfo={info([step('ContactData', 'Completed')], 50)} tradingLimit={{ limit: 500 } as never} />,
    );
    expect(screen.queryByRole('button', { name: 'Increase limit' })).not.toBeInTheDocument();

    rerender(
      <KycStatusTable
        kycInfo={info([step('ContactData', 'Completed')], 0)}
        tradingLimit={{ limit: 500 } as never}
        onLimitIncrease={onLimitIncrease}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Increase limit' }));
    expect(onLimitIncrease).toHaveBeenCalledTimes(1);
  });
});

describe('KycStatus', () => {
  it('shows nothing without a user', async () => {
    mockUserContext.user = undefined;
    const { container } = await renderStatus();

    expect(container).toBeEmptyDOMElement();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
  });

  // useKycHelper reads requestLimitIncrease of the session account's user and answers false for a missing capability
  // (kyc-helper.hook.test.tsx); the fallback follows only that answer.
  it.each([
    ['offers it', 0, true, LIMIT_REQUEST],
    ['does not offer it (missing KYC or no capability)', 50, false, '/kyc'],
  ])('leads the fallback limit button where the API %s', async (_, level, allowed, target) => {
    mockKycHelper.canRequestLimitIncrease = allowed;
    // the level beside it decides nothing
    mockUserContext.user = { kyc: { level }, tradingLimit: { limit: 100 } };
    await renderStatus();

    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(screen.getByText(`Level ${level}`)).toBeInTheDocument();
    expect(screen.getByText('100 CHF')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Increase limit' })).toHaveAttribute('data-loading', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Increase limit' }));
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(target);
  });

  it('falls back to the user when the KYC info cannot be read', async () => {
    mockGetKycInfo.mockRejectedValueOnce(new Error('unavailable'));
    render(<KycStatus />);
    expect(screen.getByRole('button', { name: 'Increase limit' })).toHaveAttribute('data-loading', 'true');
    await act(async () => undefined);

    expect(mockGetKycInfo).toHaveBeenCalledWith('HASH');
    expect(screen.getByText('Level 10')).toBeInTheDocument();
    expect(screen.queryByTestId('step')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Increase limit' })).toHaveAttribute('data-loading', 'false');
  });

  it('continues open steps with the limit button and the start button', async () => {
    mockGetKycInfo.mockResolvedValueOnce(info([step('ContactData', 'NotStarted')]));
    await renderStatus();

    fireEvent.click(screen.getByRole('button', { name: 'Increase limit' }));
    expect(mockNavigate).toHaveBeenLastCalledWith('/kyc');
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(mockNavigate).toHaveBeenLastCalledWith('/kyc');
  });

  it('names a started KYC Continue and hides the start button where it is not asked for', async () => {
    mockGetKycInfo.mockResolvedValue(info([step('ContactData', 'Completed'), step('PersonalData', 'NotStarted')]));
    const view = await renderStatus();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    view.unmount();

    await renderStatus(false);
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });

  it('offers the limit request after the last step where the API allows it', async () => {
    mockKycHelper.canRequestLimitIncrease = true;
    mockGetKycInfo.mockResolvedValueOnce(info([step('ContactData', 'Completed')], 10));
    await renderStatus();

    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Increase limit' }));
    expect(mockNavigate).toHaveBeenCalledWith(LIMIT_REQUEST);
  });

  it('offers nothing after the last step where the API does not allow the limit request, whatever the level', async () => {
    mockGetKycInfo.mockResolvedValueOnce(info([step('ContactData', 'Completed')], 50));
    await renderStatus();

    expect(screen.queryByRole('button', { name: 'Increase limit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
  });

  // An approval after the login: the KYC info loaded now is complete, the user loaded at the login still says no.
  // The user of the same account is loaded again, and its fresh capability offers the limit request in this session.
  // The answers already refreshed live for the whole app, so each of these tests uses a KYC code of its own.
  it('loads the user again when a fresh KYC info is complete and offers the limit request of the fresh user', async () => {
    mockUserContext.user = { kyc: { level: 10, hash: 'APPROVED' }, tradingLimit: { limit: 100 } };
    mockGetKycInfo.mockResolvedValue(info([step('ContactData', 'Completed'), step('DfxApproval', 'Completed')], 50));
    const { rerender } = await renderStatus();

    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Increase limit' })).not.toBeInTheDocument();

    mockKycHelper.canRequestLimitIncrease = true;
    rerender(<KycStatus />);
    fireEvent.click(screen.getByRole('button', { name: 'Increase limit' }));
    expect(mockNavigate).toHaveBeenCalledWith(LIMIT_REQUEST);
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
  });

  // The account screen shows a spinner while the user loads and mounts the status again afterwards.
  it('loads the user again only once when the screen mounts the status again after the reload', async () => {
    mockUserContext.user = { kyc: { level: 10, hash: 'REMOUNT' }, tradingLimit: { limit: 100 } };
    mockGetKycInfo.mockResolvedValue(info([step('ContactData', 'Completed'), step('Ident', 'InReview')], 30));
    const first = await renderStatus();
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    first.unmount();

    // a successful load puts a new user object into the SDK's context, here one that still allows no limit request
    mockUserContext.user = { ...mockUserContext.user };
    const second = await renderStatus();
    second.unmount();
    await renderStatus();

    expect(mockGetKycInfo).toHaveBeenCalledTimes(3);
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Increase limit' })).not.toBeInTheDocument();
  });

  it('loads the user again for a new state of the steps of the same KYC code', async () => {
    mockUserContext.user = { kyc: { level: 10, hash: 'PROGRESS' }, tradingLimit: { limit: 100 } };
    mockGetKycInfo.mockResolvedValueOnce(info([step('Ident', 'InReview')], 30));
    const first = await renderStatus();
    first.unmount();

    mockGetKycInfo.mockResolvedValueOnce(info([step('Ident', 'Completed')], 50));
    await renderStatus();

    expect(mockReloadUser).toHaveBeenCalledTimes(2);
  });

  // Staff can set the level without a step, and an approval stores the completed step before the level.
  it('loads the user again when only the level rises and the steps stay the same', async () => {
    const steps = [step('Ident', 'Completed'), step('DfxApproval', 'Completed')];
    mockUserContext.user = { kyc: { level: 30, hash: 'LEVEL' }, tradingLimit: { limit: 100 } };
    mockGetKycInfo.mockResolvedValueOnce(info(steps, 30));
    const first = await renderStatus();
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    first.unmount();

    mockUserContext.user = { ...mockUserContext.user };
    mockGetKycInfo.mockResolvedValueOnce(info(steps, 50));
    await renderStatus();

    expect(mockReloadUser).toHaveBeenCalledTimes(2);
  });

  // After a failed load the SDK's context still holds the same user object, and the account screen mounts the status
  // again, as after a successful one. That mount must not load again by itself, or a lasting failure would never end.
  it.each([
    ['the KYC info is read again', 'FAILED', true],
    ['the KYC info cannot be read either', 'FAILED-BOTH', false],
  ])('loads the user again the next time the status is shown after a failed load: %s', async (_, hash, isInfoRead) => {
    const completed = info([step('DfxApproval', 'Completed')], 50);
    mockUserContext.user = { kyc: { level: 30, hash }, tradingLimit: { limit: 100 } };
    mockGetKycInfo.mockResolvedValueOnce(completed);
    const first = await renderStatus();
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    first.unmount();

    if (isInfoRead) mockGetKycInfo.mockResolvedValueOnce(completed);
    else mockGetKycInfo.mockRejectedValueOnce(new Error('unavailable'));
    const afterFailure = await renderStatus();
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    afterFailure.unmount();

    mockGetKycInfo.mockResolvedValue(completed);
    const nextVisit = await renderStatus();
    expect(mockReloadUser).toHaveBeenCalledTimes(2);
    nextVisit.unmount();

    // this load succeeds: the fresh user offers the limit request and is not loaded again
    mockUserContext.user = { ...mockUserContext.user };
    mockKycHelper.canRequestLimitIncrease = true;
    await renderStatus();
    expect(screen.getByRole('button', { name: 'Increase limit' })).toBeInTheDocument();
    expect(mockReloadUser).toHaveBeenCalledTimes(2);
  });

  // The account screen mounts the status for a moment before it loads its own data: a failure of that abandoned read
  // says nothing about the status shown now.
  it('ignores a KYC info read that fails after the status was left', async () => {
    const completed = info([step('DfxApproval', 'Completed')], 50);
    mockUserContext.user = { kyc: { level: 30, hash: 'LEFT' }, tradingLimit: { limit: 100 } };
    mockGetKycInfo.mockResolvedValueOnce(completed);
    const first = await renderStatus();
    first.unmount();

    let failAbandoned: (e: Error) => void = () => undefined;
    mockGetKycInfo.mockReturnValueOnce(new Promise((_, reject) => (failAbandoned = reject)));
    render(<KycStatus />).unmount();
    await act(async () => failAbandoned(new Error('unavailable')));

    mockGetKycInfo.mockResolvedValueOnce(completed);
    await renderStatus();
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['open steps', 'OPEN', info([step('ContactData', 'Completed'), step('Ident', 'InProgress')]), false],
    ['a limit request the user already allows', 'ALLOWED', info([step('ContactData', 'Completed')]), true],
  ])('does not load the user again for %s', async (_, hash, kycInfo, allowed) => {
    mockUserContext.user = { kyc: { level: 10, hash }, tradingLimit: { limit: 100 } };
    mockKycHelper.canRequestLimitIncrease = allowed;
    mockGetKycInfo.mockResolvedValueOnce(kycInfo);
    await renderStatus();

    expect(mockReloadUser).not.toHaveBeenCalled();
  });
});
