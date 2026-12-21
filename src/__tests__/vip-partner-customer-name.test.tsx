// VipPartner customer names: the optional first name, surname and organization name of GET partner/customers in the
// collapsed customer row, below the wallet address, shown only when the screen says the session is a VipPartner. Full,
// partial and absent names with synthetic data only; the row's address, actions, details and search keep working, and
// the names cost no request. Also the role helper: exactly VipPartner, nothing else.

const mockGetCustomers = jest.fn();
const mockGetCustomer = jest.fn();
const mockGetCommission = jest.fn();

// The ESM package @dfx.swiss/react is not transformed by jest: keep the real hook module (enums, types) from
// loading it through guarded-api.hook, and give the utils the component imports what they need at runtime.
jest.mock('@dfx.swiss/react', () => ({ UserRole: {}, Utils: {} }));

jest.mock('src/hooks/guarded-api.hook', () => ({
  useGuardedApi: () => ({ call: jest.fn() }),
}));

jest.mock('src/hooks/partner-customer.hook', () => ({
  ...jest.requireActual('src/hooks/partner-customer.hook'),
  usePartnerCustomers: () => ({
    getCustomers: mockGetCustomers,
    getCustomer: mockGetCustomer,
    getCommission: mockGetCommission,
  }),
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

const mockSettings = {
  translate: (_namespace: string, key: string, params?: Record<string, string>) =>
    params ? key.replace(/\{\{(\w+)\}\}/g, (_match, name) => params[name] ?? '') : key,
};

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => mockSettings,
}));

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PartnerCustomerOverview } from 'src/components/partner/partner-customer-overview';
import { VipPartnerCustomerName, vipPartnerCustomerPersonName } from 'src/components/partner/vip-partner-customer-name';
import { PartnerCustomer, PartnerOnboardingFeeState } from 'src/hooks/partner-customer.hook';
import { isVipPartnerRole, VIP_PARTNER_ROLE } from 'src/util/vip-partner-role.util';

const DATE = '2026-12-01T10:00:00.000Z';

function customer(address: string, names: Partial<PartnerCustomer> = {}): PartnerCustomer {
  return {
    address,
    registered: DATE,
    onboardingFee: { state: PartnerOnboardingFeeState.ASSIGNED, amount: 800, chargeCount: 0, charges: [] },
    transactionCount: 0,
    commissionEur: 0,
    bonusChf: 0,
    ...names,
  };
}

const LONG_NAME = 'Maximiliana-Theodora-Wilhelmina-Konstantinopolitanische';
const LONG_ORGANIZATION = 'Synthetische Beispiel Holding und Beteiligungsverwaltungsgesellschaft AG';

const full = customer('0xfull', { firstname: 'Ada', surname: 'Example', organizationName: 'Example Org AG' });
const personOnly = customer('0xperson', { firstname: 'Ada', surname: 'Example' });
const organizationOnly = customer('0xorg', { organizationName: 'Example Org AG' });
const firstnameOnly = customer('0xfirst', { firstname: 'Ada' });
const surnameOnly = customer('0xsur', { surname: 'Example' });
const blank = customer('0xblank', { firstname: '  ', surname: '', organizationName: ' ' });
const absent = customer('0xabsent');
const long = customer('0xlong', { firstname: LONG_NAME, surname: LONG_NAME, organizationName: LONG_ORGANIZATION });

function item(address: string): HTMLElement {
  return screen.getByText(address, { selector: 'p' }).closest('li') as HTMLElement;
}

function names(address: string): string[] {
  const block = within(item(address)).queryByTestId('vip-partner-customer-name');
  return block ? Array.from(block.children).map((line) => line.textContent ?? '') : [];
}

describe('isVipPartnerRole', () => {
  it('accepts exactly the VipPartner role', () => {
    expect(VIP_PARTNER_ROLE).toBe('VipPartner');
    expect(isVipPartnerRole('VipPartner')).toBe(true);
  });

  it.each(['Partner', 'VIP', 'Admin', 'SuperAdmin', 'Support', 'Compliance', 'User', 'vippartner', 'VipPartner ', ''])(
    'refuses %p',
    (role) => {
      expect(isVipPartnerRole(role)).toBe(false);
    },
  );

  it('refuses a missing role', () => {
    expect(isVipPartnerRole(undefined)).toBe(false);
  });
});

describe('vipPartnerCustomerPersonName', () => {
  it('joins the first name and the surname as far as they are sent', () => {
    expect(vipPartnerCustomerPersonName({ firstname: 'Ada', surname: 'Example' })).toBe('Ada Example');
    expect(vipPartnerCustomerPersonName({ firstname: ' Ada ', surname: undefined })).toBe('Ada');
    expect(vipPartnerCustomerPersonName({ firstname: undefined, surname: 'Example' })).toBe('Example');
    expect(vipPartnerCustomerPersonName({ firstname: ' ', surname: '' })).toBeUndefined();
    expect(vipPartnerCustomerPersonName({})).toBeUndefined();
  });
});

describe('VipPartnerCustomerName', () => {
  it('shows the person and the organization, each on its own line', () => {
    render(<VipPartnerCustomerName customer={full} />);

    const block = screen.getByTestId('vip-partner-customer-name');
    expect(Array.from(block.children).map((line) => line.textContent)).toEqual(['Ada Example', 'Example Org AG']);
  });

  it('renders nothing without a name and without an organization', () => {
    const { container } = render(<VipPartnerCustomerName customer={blank} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lets long names wrap inside their cell', () => {
    render(<VipPartnerCustomerName customer={long} />);

    const block = screen.getByTestId('vip-partner-customer-name');
    expect(block).toHaveClass('min-w-0');
    for (const line of Array.from(block.children)) expect(line).toHaveClass('break-words');
  });
});

describe('PartnerCustomerOverview with customer names', () => {
  const customers = [full, personOnly, organizationOnly, firstnameOnly, surnameOnly, blank, absent, long];

  beforeEach(() => {
    mockGetCustomers.mockReset();
    mockGetCustomer.mockReset();
    mockGetCommission.mockReset();
    mockGetCommission.mockResolvedValue({ openCreditEur: 0, commissions: [] });
    mockGetCustomers.mockResolvedValue({ total: customers.length, customers });
  });

  function renderOverview(showCustomerNames?: boolean) {
    const onAssign = jest.fn();
    const onRemove = jest.fn();
    const view = render(
      <PartnerCustomerOverview
        reloadKey={0}
        isSaving={false}
        onAssign={onAssign}
        onRemove={onRemove}
        showCustomerNames={showCustomerNames}
      />,
    );
    return { ...view, onAssign, onRemove };
  }

  it('shows full, partial and absent names in the collapsed row of a VipPartner, right after the address', async () => {
    renderOverview(true);
    await waitFor(() => item('0xfull'));

    expect(names('0xfull')).toEqual(['Ada Example', 'Example Org AG']);
    expect(names('0xperson')).toEqual(['Ada Example']);
    expect(names('0xorg')).toEqual(['Example Org AG']);
    expect(names('0xfirst')).toEqual(['Ada']);
    expect(names('0xsur')).toEqual(['Example']);
    expect(names('0xblank')).toEqual([]);
    expect(names('0xabsent')).toEqual([]);
    expect(names('0xlong')).toEqual([`${LONG_NAME} ${LONG_NAME}`, LONG_ORGANIZATION]);

    // The names stand in the customer cell of the collapsed row, between the address line (address and copy button)
    // and the line with the ref and the registration date.
    const addressLine = screen.getByText('0xfull', { selector: 'p' }).closest('div') as HTMLElement;
    const block = within(item('0xfull')).getByTestId('vip-partner-customer-name');
    expect(addressLine.nextElementSibling).toBe(block);
    expect(block.nextElementSibling).toHaveTextContent('Registered on');

    // The names come with the list; nothing else is requested for them.
    expect(mockGetCustomers).toHaveBeenCalledTimes(1);
    expect(mockGetCustomer).not.toHaveBeenCalled();
  });

  it.each([
    ['by default', undefined],
    ['when the session is no VipPartner', false],
  ])('shows no names %s, whatever the answer holds', async (_label, showCustomerNames) => {
    renderOverview(showCustomerNames);
    await waitFor(() => item('0xfull'));

    expect(screen.queryAllByTestId('vip-partner-customer-name')).toHaveLength(0);
    expect(screen.queryByText('Ada Example')).toBeNull();
    expect(screen.queryByText('Example Org AG')).toBeNull();
    // The row itself is unchanged.
    expect(screen.getAllByTestId('partner-customer')).toHaveLength(customers.length);
    expect(within(item('0xfull')).getByRole('button', { name: 'Assign fee' })).toBeEnabled();
  });

  it('hides and shows the names with the session without loading the list again', async () => {
    const { rerender } = renderOverview(true);
    await waitFor(() => item('0xfull'));
    expect(names('0xfull')).toEqual(['Ada Example', 'Example Org AG']);

    const props = { reloadKey: 0, isSaving: false, onAssign: jest.fn(), onRemove: jest.fn() };
    rerender(<PartnerCustomerOverview {...props} showCustomerNames={false} />);
    expect(screen.queryAllByTestId('vip-partner-customer-name')).toHaveLength(0);

    rerender(<PartnerCustomerOverview {...props} showCustomerNames />);
    expect(names('0xfull')).toEqual(['Ada Example', 'Example Org AG']);
    expect(mockGetCustomers).toHaveBeenCalledTimes(1);
  });

  it('keeps the actions and the details of a row with names', async () => {
    mockGetCustomer.mockResolvedValue({ address: '0xfull', transactions: [], commissions: [] });
    const { onAssign, onRemove } = renderOverview(true);
    await waitFor(() => item('0xfull'));

    fireEvent.click(within(item('0xfull')).getByRole('button', { name: 'Assign fee' }));
    fireEvent.click(within(item('0xfull')).getByRole('button', { name: 'Remove fee' }));
    expect(onAssign).toHaveBeenCalledWith(full);
    expect(onRemove).toHaveBeenCalledWith('0xfull');

    fireEvent.click(within(item('0xfull')).getByRole('button', { name: 'Show details' }));
    await waitFor(() => expect(mockGetCustomer).toHaveBeenCalledTimes(1));
    expect(mockGetCustomer.mock.calls[0][0]).toBe('0xfull');
    // The names stay in the row while the details are open.
    expect(names('0xfull')).toEqual(['Ada Example', 'Example Org AG']);
  });

  it('keeps the search by address with names in the rows', async () => {
    renderOverview(true);
    await waitFor(() => item('0xfull'));

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search customers' }), { target: { value: '0xorg' } });
    expect(screen.getAllByTestId('partner-customer')).toHaveLength(1);
    expect(names('0xorg')).toEqual(['Example Org AG']);
  });
});
