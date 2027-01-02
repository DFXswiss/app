import React from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { KycStatus, KycStatusTable, useKycStepIcon } from '../components/kyc-status';

// The KYC status of the account screen and the KYC overview. Whether a completed KYC offers the limit request is the
// API's requestLimitIncrease of the session's account (useKycHelper().canRequestLimitIncrease, also in the fallback
// without KYC info), never the KYC level.

const mockNavigate = jest.fn();
const mockGetKycInfo = jest.fn();
const mockRefreshUser = jest.fn();
const mockCustomer: { user?: { accountId: number; kyc: { level: number; hash?: string }; tradingLimit: unknown } } = {};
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
  useUserContext: () => ({ user: mockCustomer.user, isUserLoading: false }),
  useAuthContext: () => ({ session: { account: 1 } }),
}));
// when the provider loads the user again is its own rule: session-user.context.test.tsx and session-user-refresh.test.tsx;
// confirmedReason names the KYC answer for which a fresh user has answered
// confirmedReason names the KYC answer for which a fresh user has answered; isDisputed: the customer user is unsettled and
// grants nothing
const mockSessionUser: { confirmedReason?: string; isDisputed?: boolean } = {};
jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => ({
    refreshUser: mockRefreshUser,
    confirmedReason: mockSessionUser.confirmedReason,
    isDisputed: mockSessionUser.isDisputed,
  }),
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
  mockSessionUser.confirmedReason = undefined;
  mockSessionUser.isDisputed = undefined;
  mockCustomer.user = { accountId: 1, kyc: { level: 10, hash: 'HASH' }, tradingLimit: { limit: 100 } };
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
    mockCustomer.user = undefined;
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
    mockCustomer.user = { accountId: 1, kyc: { level }, tradingLimit: { limit: 100 } };
    await renderStatus();

    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(screen.getByText(`Level ${level}`)).toBeInTheDocument();
    expect(screen.getByText('100 CHF')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Increase limit' })).toHaveAttribute('data-loading', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Increase limit' }));
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(target);
  });

  // After the KYC info failed, the fallback arrow reads the customer user. During a dispute that user is unsettled with
  // every capability withheld: the arrow waits and leads nowhere, so a verified customer is not sent into the KYC flow;
  // the settled answer then decides either way.
  it.each([
    ['grant', true, LIMIT_REQUEST],
    ['denial', false, '/kyc'],
  ])(
    'lets the fallback limit button wait during a dispute and then follow the settled %s',
    async (_, allowed, target) => {
      mockGetKycInfo.mockRejectedValue(new Error('unavailable'));
      mockSessionUser.isDisputed = true;
      const view = await renderStatus();
      const arrow = () => screen.getByRole('button', { name: 'Increase limit' });

      expect(screen.getByText('Level 10')).toBeInTheDocument();
      expect(arrow()).toHaveAttribute('data-loading', 'true');
      fireEvent.click(arrow());
      expect(mockNavigate).not.toHaveBeenCalled();

      mockSessionUser.isDisputed = false;
      mockKycHelper.canRequestLimitIncrease = allowed;
      view.rerender(<KycStatus />);
      await act(async () => undefined);
      expect(arrow()).toHaveAttribute('data-loading', 'false');
      fireEvent.click(arrow());
      expect(mockNavigate).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenCalledWith(target);
    },
  );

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

  it('offers the limit request after the last step where the fresh user of the API allows it', async () => {
    mockKycHelper.canRequestLimitIncrease = true;
    mockSessionUser.confirmedReason = '10|ContactData:Completed';
    mockGetKycInfo.mockResolvedValueOnce(info([step('ContactData', 'Completed')], 10));
    await renderStatus();

    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Increase limit' }));
    expect(mockNavigate).toHaveBeenCalledWith(LIMIT_REQUEST);
  });

  // A grant of a user loaded before this KYC info is not authoritative: the KYC info can contradict it (a downgrade to
  // level 30 with a step back in review). Until a user loaded for this KYC info has answered, no limit action is offered;
  // a failed load leaves it withheld, and the user that then answers decides.
  it('withholds a grant that a fresh downgraded KYC info contradicts until the fresh user answered', async () => {
    mockKycHelper.canRequestLimitIncrease = true;
    const reason = '30|ContactData:Completed,Ident:InReview';
    mockGetKycInfo.mockResolvedValue(info([step('ContactData', 'Completed'), step('Ident', 'InReview')], 30));
    const { rerender } = await renderStatus();

    expect(mockRefreshUser.mock.calls).toEqual([[reason]]);
    expect(screen.queryByRole('button', { name: 'Increase limit' })).not.toBeInTheDocument();

    // the load failed: the reason is not confirmed, the old grant still counts for nothing
    rerender(<KycStatus />);
    expect(screen.queryByRole('button', { name: 'Increase limit' })).not.toBeInTheDocument();

    // the fresh user of the downgraded account denies it
    mockKycHelper.canRequestLimitIncrease = false;
    mockSessionUser.confirmedReason = reason;
    rerender(<KycStatus />);
    expect(screen.queryByRole('button', { name: 'Increase limit' })).not.toBeInTheDocument();

    // or it still allows it: then the fresh answer decides
    mockKycHelper.canRequestLimitIncrease = true;
    rerender(<KycStatus />);
    fireEvent.click(screen.getByRole('button', { name: 'Increase limit' }));
    expect(mockNavigate).toHaveBeenCalledWith(LIMIT_REQUEST);
    expect(mockRefreshUser).toHaveBeenCalledTimes(1);
  });

  it('offers nothing after the last step where the API does not allow the limit request, whatever the level', async () => {
    mockGetKycInfo.mockResolvedValueOnce(info([step('ContactData', 'Completed')], 50));
    await renderStatus();

    expect(screen.queryByRole('button', { name: 'Increase limit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
  });

  // An approval after the login: the KYC info loaded now is complete, the user loaded at the login still says no.
  // The user of the session's account is asked for again, and its fresh capability offers the limit request.
  it('asks for a fresh user when the KYC info is complete and offers the limit request of that user', async () => {
    mockGetKycInfo.mockResolvedValue(info([step('ContactData', 'Completed'), step('DfxApproval', 'Completed')], 50));
    const { rerender } = await renderStatus();

    expect(mockRefreshUser.mock.calls).toEqual([['50|ContactData:Completed,DfxApproval:Completed']]);
    expect(screen.queryByRole('button', { name: 'Increase limit' })).not.toBeInTheDocument();

    mockKycHelper.canRequestLimitIncrease = true;
    mockSessionUser.confirmedReason = '50|ContactData:Completed,DfxApproval:Completed';
    rerender(<KycStatus />);
    fireEvent.click(screen.getByRole('button', { name: 'Increase limit' }));
    expect(mockNavigate).toHaveBeenCalledWith(LIMIT_REQUEST);
    expect(mockRefreshUser).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('asks for no fresh user for open steps (limit request allowed: %s)', async (allowed) => {
    mockKycHelper.canRequestLimitIncrease = allowed;
    mockGetKycInfo.mockResolvedValueOnce(info([step('ContactData', 'Completed'), step('Ident', 'InProgress')]));
    await renderStatus();

    expect(mockRefreshUser).not.toHaveBeenCalled();
  });

  // Another account signs in while the status is shown: a KYC info of the account before never shows for it, whether it
  // was read before the change or arrives after it.
  it.each([
    ['read before', true],
    ['that arrives after', false],
  ])('drops a KYC info of the previous account %s the change of the account', async (_, isReadBefore) => {
    let answerFirst: (value: never) => void = () => undefined;
    let failFirst: (reason: Error) => void = () => undefined;
    const previous = info([step('Previous', 'InProgress')], 20);
    mockGetKycInfo.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        answerFirst = resolve;
        failFirst = reject;
      }),
    );
    const { rerender } = await renderStatus();
    if (isReadBefore) {
      await act(async () => answerFirst(previous));
      expect(screen.getByTestId('step')).toHaveTextContent('Previous');
    }

    mockCustomer.user = { accountId: 1, kyc: { level: 30, hash: 'NEXT' }, tradingLimit: { limit: 300 } };
    mockGetKycInfo.mockRejectedValueOnce(new Error('unavailable'));
    rerender(<KycStatus />);
    expect(screen.queryByTestId('step')).not.toBeInTheDocument();
    await act(async () => (isReadBefore ? failFirst(new Error('late')) : answerFirst(previous)));

    expect(mockGetKycInfo).toHaveBeenLastCalledWith('NEXT');
    expect(screen.queryByTestId('step')).not.toBeInTheDocument();
    expect(screen.getByText('Level 30')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Increase limit' })).toHaveAttribute('data-loading', 'false');
  });
});
