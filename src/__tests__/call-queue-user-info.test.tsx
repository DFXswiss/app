// Component tests for CallQueueUserInfo: the account rows, the primary user and recommender it picks, and the
// phone-call check dates it shows or highlights.

import { render, screen } from '@testing-library/react';
import { CallQueueUserInfo } from 'src/components/compliance/call-queue/call-queue-user-info';
import type { KycStepInfo, UserDataDetail, UserInfo } from 'src/hooks/compliance.hook';

jest.mock('src/util/compliance-helpers', () => ({
  findLatestStep: jest.requireActual('src/util/compliance-helpers').findLatestStep,
  formatBirthday: (value: string) => `b:${value}`,
  formatDateTime: (value: string) => `dt:${value}`,
}));

function user(overrides: Partial<UserInfo> = {}): UserInfo {
  return { id: 1, address: '0xabc', role: 'User', status: 'NA', created: '2025-01-01T00:00:00.000Z', ...overrides };
}

function step(overrides: Partial<KycStepInfo> = {}): KycStepInfo {
  return {
    id: 1,
    name: 'Recommendation',
    status: 'Completed',
    sequenceNumber: 1,
    created: '2025-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function value(label: string): string {
  const row = screen.getByText(label, { exact: true }).parentElement as HTMLElement;
  return (row.children[1] as HTMLElement).textContent ?? '';
}

describe('CallQueueUserInfo', () => {
  it('renders every row of a full account with the active user and the user ref name', () => {
    const userData = {
      id: 42,
      accountType: 'Personal',
      firstname: 'Ada',
      surname: 'Example',
      organization: { name: 'Org AG' },
      verifiedName: 'Ada Example',
      mail: 'ada@example.com',
      phone: '+41 00 000 00 00',
      birthday: '1980-01-01',
      nationality: { name: 'Switzerland' },
      language: { symbol: 'DE', name: 'German' },
      country: { name: 'Switzerland', symbol: 'CH' },
      status: 'Active',
      kycLevel: 50,
      kycStatus: 'Completed',
      phoneCallStatus: 'Completed',
      phoneCallAccepted: true,
      phoneCallTimes: 'Morning',
      phoneCallCheckDate: '2025-02-01T10:00:00.000Z',
    } as UserDataDetail;
    const users = [
      user({ id: 1, status: 'NA', walletName: 'Other' }),
      user({ id: 2, status: 'Active', walletName: 'DFX', ref: 'R-1', usedRef: 'U-1', refUserName: 'Ref User' }),
    ];
    const kycSteps = [step({ result: 'Accepted', recommender: { id: 9, firstname: 'Rec', surname: 'Ommender' } })];

    render(<CallQueueUserInfo title="Customer" userData={userData} users={users} kycSteps={kycSteps} />);

    expect(screen.getByRole('heading', { name: 'Customer' })).toBeInTheDocument();
    expect(value('User ID')).toBe('42');
    expect(value('Account Type')).toBe('Personal');
    expect(value('Name')).toBe('Ada Example Org AG');
    expect(value('Verified Name')).toBe('Ada Example');
    expect(value('Mail')).toBe('ada@example.com');
    expect(value('Phone')).toBe('+41 00 000 00 00');
    expect(value('Birthday')).toBe('b:1980-01-01');
    expect(value('Nationality')).toBe('Switzerland');
    expect(value('Language')).toBe('DE');
    expect(value('Country')).toBe('Switzerland');
    expect(value('Status')).toBe('Active');
    expect(value('KYC Level')).toBe('50');
    expect(value('KYC Status')).toBe('Completed');
    expect(value('Wallet')).toBe('DFX');
    expect(value('User Ref')).toBe('R-1');
    expect(value('Used Ref')).toBe('U-1');
    expect(value('Referrer (Ref Werber)')).toBe('Ref User');
    expect(value('Recommendation Step Result')).toBe('Accepted');
    expect(value('Phone Call Status')).toBe('Completed');
    expect(value('Phone Call Accepted')).toBe('true');
    expect(value('Phone Call Times')).toBe('Morning');
    expect(value('Phone Call Check Date')).toBe('dt:2025-02-01T10:00:00.000Z');
    expect(screen.queryByText('Phone Call IP Check Date')).toBeNull();
    expect(screen.getByText('Phone Call Check Date').className).toContain('text-dfxGray-700');
  });

  it('shows a dash for every missing value of an empty account', () => {
    render(<CallQueueUserInfo title="Customer" userData={{} as UserDataDetail} />);

    for (const label of ['User ID', 'Name', 'Birthday', 'Language', 'Country', 'KYC Level', 'Wallet']) {
      expect(value(label)).toBe('-');
    }
    expect(value('Referrer (Ref Werber)')).toBe('-');
    expect(value('Recommendation Step Result')).toBe('-');
    expect(value('Phone Call Accepted')).toBe('-');
    expect(screen.queryByText('Phone Call Check Date')).toBeNull();
  });

  it('falls back to the first user, the recommender name and the fallback fields', () => {
    const userData = {
      language: { name: 'German' },
      country: { symbol: 'CH' },
      phoneCallAccepted: false,
    } as UserDataDetail;
    const users = [user({ id: 3, status: 'NA', walletName: 'First' }), user({ id: 4, status: 'Blocked' })];
    const kycSteps = [step({ name: 'Ident', result: 'Ignored' }), step({ recommender: { id: 9, firstname: 'Rec' } })];

    render(<CallQueueUserInfo title="Customer" userData={userData} users={users} kycSteps={kycSteps} />);

    expect(value('Language')).toBe('German');
    expect(value('Country')).toBe('CH');
    expect(value('Phone Call Accepted')).toBe('false');
    expect(value('Wallet')).toBe('First');
    expect(value('Referrer (Ref Werber)')).toBe('Rec');
    expect(value('Recommendation Step Result')).toBe('-');
  });

  it('has no referrer for an empty user list, a step without recommender or a recommender without a name', () => {
    const { rerender } = render(
      <CallQueueUserInfo title="Customer" userData={{} as UserDataDetail} users={[]} kycSteps={[step()]} />,
    );
    expect(value('Wallet')).toBe('-');
    expect(value('Referrer (Ref Werber)')).toBe('-');

    rerender(
      <CallQueueUserInfo
        title="Customer"
        userData={{} as UserDataDetail}
        kycSteps={[step({ recommender: { id: 9 } })]}
      />,
    );
    expect(value('Referrer (Ref Werber)')).toBe('-');
  });

  // The same step order as the KYC review (findLatestStep): an open review first, then the newest row
  it('reads result and recommender of the newest Recommendation step, not the first in the list', () => {
    const kycSteps = [
      step({ id: 1, sequenceNumber: 0, status: 'Failed', result: 'Old', recommender: { id: 7, firstname: 'Old' } }),
      step({ id: 3, sequenceNumber: 2, status: 'Completed', result: 'Newest' }),
      step({ id: 2, sequenceNumber: 1, status: 'Completed', result: 'Mid', recommender: { id: 8, firstname: 'New' } }),
    ];

    render(<CallQueueUserInfo title="Customer" userData={{} as UserDataDetail} kycSteps={kycSteps} />);

    expect(value('Recommendation Step Result')).toBe('Newest');
    expect(value('Referrer (Ref Werber)')).toBe('New');
  });

  it('reads the open Recommendation review before a newer completed step', () => {
    const kycSteps = [
      step({ id: 5, sequenceNumber: 1, status: 'Completed', result: 'Done' }),
      step({ id: 4, sequenceNumber: 0, status: 'ManualReview', result: 'Open' }),
    ];

    render(<CallQueueUserInfo title="Customer" userData={{} as UserDataDetail} kycSteps={kycSteps} />);

    expect(value('Recommendation Step Result')).toBe('Open');
  });

  it('highlights the requested check date and shows a dash when it is not set', () => {
    const userData = { phoneCallIpCountryCheckDate: '2025-03-01T10:00:00.000Z' } as UserDataDetail;

    render(<CallQueueUserInfo title="Customer" userData={userData} highlightCheckDateField="phoneCallIpCheckDate" />);

    expect(value('Phone Call IP Check Date')).toBe('-');
    expect(screen.getByText('Phone Call IP Check Date').className).toContain('font-semibold');
    expect((screen.getByText('Phone Call IP Check Date').parentElement as HTMLElement).className).toContain(
      'bg-dfxBlue-100',
    );
    expect(value('Phone Call IP Country Check Date')).toBe('dt:2025-03-01T10:00:00.000Z');
    expect(screen.queryByText('Phone Call External Account Check Date')).toBeNull();
  });
});
