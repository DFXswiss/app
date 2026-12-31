import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { KycStatus, KycStatusTable, useKycStepIcon } from '../components/kyc-status';

const mockNavigate = jest.fn();
const mockGetKycInfo = jest.fn();
const mockUseUserContext = jest.fn();
const mockUseCustomerUser = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  KycLevel: { Link: 10, Sell: 20, Completed: 50 },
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
  isStepDone: (step: { status: string }) => step.status === 'Completed',
  useKyc: () => ({ getKycInfo: mockGetKycInfo }),
  useUserContext: () => mockUseUserContext(),
}));

jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  return {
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
    StyledButton: ({ label, onClick }: any) => React.createElement('button', { type: 'button', onClick }, label),
    StyledButtonWidth: { FULL: 'full' },
    StyledDataTable: ({ label, children }: any) =>
      React.createElement('section', { 'data-testid': 'table', 'data-label': label ?? '' }, children),
    StyledDataTableExpandableRow: ({ label, expansionItems, children }: any) =>
      React.createElement(
        'div',
        { 'data-testid': `row-${label}` },
        children,
        expansionItems.map((item: any, index: number) =>
          React.createElement('span', { key: index, 'data-testid': 'step', 'data-icon': item.icon ?? '' }, [
            `${item.label}: ${item.text}`,
          ]),
        ),
      ),
    StyledDataTableRow: ({ label, children }: any) =>
      React.createElement('div', { 'data-testid': `row-${label}` }, children),
    StyledIconButton: ({ onClick, isLoading }: any) =>
      React.createElement('button', {
        type: 'button',
        'aria-label': 'raise limit',
        'data-loading': Boolean(isLoading),
        onClick,
      }),
  };
});

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_group: string, key: string) => key }),
}));

jest.mock('../hooks/kyc-helper.hook', () => ({
  useKycHelper: () => ({
    levelToString: (level: number) => `level ${level}`,
    limitToString: (limit: { limit: number }) => `limit ${limit.limit}`,
    nameToString: (name: string) => name,
    typeToString: (type: string) => type,
  }),
}));

jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

jest.mock('../hooks/customer-user.hook', () => ({ useCustomerUser: () => mockUseCustomerUser() }));

const LIMIT_REQUEST = { pathname: '/support/issue', search: '?issue-type=LimitRequest' };
const TRADING_LIMIT = { limit: 1000, period: 'Year' };

function step(status: string, type?: string) {
  return { name: 'Ident', type, status };
}

function kycInfo(kycLevel: number, statuses: string[]) {
  return { kycLevel, tradingLimit: TRADING_LIMIT, kycSteps: statuses.map((status) => step(status)) };
}

function signedIn(hash: string | undefined, level = 30) {
  mockUseUserContext.mockReturnValue({ user: { kyc: { hash, level }, tradingLimit: TRADING_LIMIT } });
}

function customer(capabilities?: object) {
  mockUseCustomerUser.mockReturnValue({ user: capabilities ? { capabilities } : {}, isSettled: true });
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  customer();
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
  ])('maps the status %s to its icon and label', (status, icon, label, size) => {
    const { result } = renderHook(() => useKycStepIcon());
    expect(result.current(step(status) as never)).toEqual({ icon, label, size });
  });
});

describe('KycStatusTable', () => {
  it('lists the steps with their type and offers the limit button while a step is open', () => {
    const onLimitIncrease = jest.fn();
    render(
      <KycStatusTable
        kycInfo={{ kycLevel: 20, kycSteps: [step('Completed', 'Auto'), step('InProgress')] } as never}
        tradingLimit={TRADING_LIMIT as never}
        onLimitIncrease={onLimitIncrease}
      />,
    );
    expect(screen.getByTestId('table')).toHaveAttribute('data-label', 'KYC');
    expect(screen.getAllByTestId('step').map((s) => s.textContent)).toEqual([
      'Ident (Auto): Completed',
      'Ident: In progress',
    ]);
    expect(screen.getByTestId('row-KYC level')).toHaveTextContent('level 20');
    fireEvent.click(screen.getByRole('button', { name: 'raise limit' }));
    expect(onLimitIncrease).toHaveBeenCalled();
  });

  it('shows a step of a status without an icon with an empty text', () => {
    render(
      <KycStatusTable
        kycInfo={{ kycLevel: 20, kycSteps: [step('Unknown'), step('OnHold')] } as never}
        tradingLimit={TRADING_LIMIT as never}
      />,
    );
    expect(screen.getAllByTestId('step').map((s) => [s.textContent, s.getAttribute('data-icon')])).toEqual([
      ['Ident: ', ''],
      ['Ident: ', 'checkbox-empty'],
    ]);
  });

  it('shows no label, no steps and no limit button when all steps are done below level 50', () => {
    render(
      <KycStatusTable
        kycInfo={{ kycLevel: 30, kycSteps: [] } as never}
        tradingLimit={TRADING_LIMIT as never}
        showLabel={false}
        onLimitIncrease={jest.fn()}
      />,
    );
    expect(screen.getByTestId('table')).toHaveAttribute('data-label', '');
    expect(screen.queryByTestId('step')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'raise limit' })).not.toBeInTheDocument();
  });

  it('offers the limit button at level 50 with all steps done, and none without a handler', () => {
    const { rerender } = render(
      <KycStatusTable
        kycInfo={{ kycLevel: 50, kycSteps: [step('Completed')] } as never}
        tradingLimit={TRADING_LIMIT as never}
        onLimitIncrease={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'raise limit' })).toBeInTheDocument();
    rerender(
      <KycStatusTable
        kycInfo={{ kycLevel: 50, kycSteps: [step('Completed')] } as never}
        tradingLimit={TRADING_LIMIT as never}
      />,
    );
    expect(screen.queryByRole('button', { name: 'raise limit' })).not.toBeInTheDocument();
  });
});

describe('KycStatus', () => {
  it('renders nothing without a user', () => {
    mockUseUserContext.mockReturnValue({ user: undefined });
    const { container } = render(<KycStatus />);
    expect(container).toBeEmptyDOMElement();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
  });

  describe('without KYC info (no hash, or the KYC info failed)', () => {
    it('shows the level and limit of the user and loads nothing without a hash', async () => {
      signedIn(undefined, 30);
      render(<KycStatus />);
      await settle();
      expect(mockGetKycInfo).not.toHaveBeenCalled();
      expect(screen.getByTestId('row-KYC level')).toHaveTextContent('level 30');
      expect(screen.getByTestId('row-Trading limit')).toHaveTextContent('limit 1000');
      expect(screen.getByRole('button', { name: 'raise limit' })).toHaveAttribute('data-loading', 'false');
    });

    it('sends the limit button to the limit request where the API offers it', async () => {
      signedIn(undefined, 30);
      customer({ requestLimitIncrease: { available: true } });
      render(<KycStatus />);
      await settle();
      fireEvent.click(screen.getByRole('button', { name: 'raise limit' }));
      expect(mockNavigate).toHaveBeenCalledWith(LIMIT_REQUEST);
    });

    it('sends the limit button to the KYC flow where the API names the missing KYC, even at level 50', async () => {
      signedIn(undefined, 50);
      customer({ requestLimitIncrease: { available: false, missingPrerequisite: 'Kyc' } });
      render(<KycStatus />);
      await settle();
      fireEvent.click(screen.getByRole('button', { name: 'raise limit' }));
      expect(mockNavigate).toHaveBeenCalledWith('/kyc');
    });

    it('sends the limit button to the KYC flow for an API that sends no capability', async () => {
      signedIn(undefined, 50);
      customer();
      render(<KycStatus />);
      await settle();
      fireEvent.click(screen.getByRole('button', { name: 'raise limit' }));
      expect(mockNavigate).toHaveBeenCalledWith('/kyc');
      expect(mockNavigate).not.toHaveBeenCalledWith(LIMIT_REQUEST);
    });

    it('keeps the fallback when the KYC info fails to load', async () => {
      signedIn('hash', 30);
      mockGetKycInfo.mockRejectedValue(new Error('offline'));
      render(<KycStatus />);
      expect(screen.getByRole('button', { name: 'raise limit' })).toHaveAttribute('data-loading', 'true');
      await settle();
      expect(mockGetKycInfo).toHaveBeenCalledWith('hash');
      expect(screen.getByTestId('row-KYC level')).toHaveTextContent('level 30');
      expect(screen.getByRole('button', { name: 'raise limit' })).toHaveAttribute('data-loading', 'false');
    });
  });

  describe('with KYC info', () => {
    it('offers Start before any step began and leads it and the limit button to the KYC flow', async () => {
      signedIn('hash');
      mockGetKycInfo.mockResolvedValue(kycInfo(0, ['NotStarted']));
      render(<KycStatus />);
      await settle();
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));
      expect(mockNavigate).toHaveBeenCalledWith('/kyc');
      mockNavigate.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'raise limit' }));
      expect(mockNavigate).toHaveBeenCalledWith('/kyc');
    });

    it('offers Continue once a step began', async () => {
      signedIn('hash');
      mockGetKycInfo.mockResolvedValue(kycInfo(10, ['Completed', 'InProgress']));
      render(<KycStatus />);
      await settle();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    });

    it('hides the start button when asked to', async () => {
      signedIn('hash');
      mockGetKycInfo.mockResolvedValue(kycInfo(10, ['InProgress']));
      render(<KycStatus showStartButton={false} />);
      await settle();
      expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    });

    it('leads the limit button to the limit request once all steps are done', async () => {
      signedIn('hash');
      mockGetKycInfo.mockResolvedValue(kycInfo(50, ['Completed']));
      render(<KycStatus />);
      await settle();
      expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'raise limit' }));
      expect(mockNavigate).toHaveBeenCalledWith(LIMIT_REQUEST);
    });
  });
});
