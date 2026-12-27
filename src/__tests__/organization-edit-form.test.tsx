const mockStaffName: { name?: string; isLoading: boolean; error?: string } = {
  name: 'Staff Example',
  isLoading: false,
};
let mockCountries = [
  { id: 1, symbol: 'CH', name: 'Switzerland' },
  { id: 2, symbol: 'DE', name: 'Germany' },
];

jest.mock('@dfx.swiss/react', () => ({
  UserRole: {
    USER: 'User',
    VIP: 'VIP',
    SUPPORT: 'Support',
    MARKETING: 'Marketing',
    COMPLIANCE: 'Compliance',
    ADMIN: 'Admin',
  },
}));

jest.mock('src/hooks/staff-verified-name.hook', () => ({
  useStaffVerifiedName: () => mockStaffName,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ countries: mockCountries }),
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OrganizationEditForm } from 'src/components/compliance/organization-edit-form';
import type { OrganizationDetail } from 'src/hooks/compliance.hook';

const mockSave = jest.fn();

const ALL_FIELDS = ['name', 'street', 'houseNumber', 'zip', 'location'] as const;
const COMPLIANCE_FIELDS = ['street', 'houseNumber', 'zip', 'location'] as const;

interface FormProps {
  userDataId: number;
  organization: OrganizationDetail;
  fields: readonly (typeof ALL_FIELDS)[number][];
  onCancel: jest.Mock;
}

function organization(overrides: Partial<OrganizationDetail> = {}): OrganizationDetail {
  return {
    id: 5,
    name: 'DFX AG',
    street: 'Bahnhofstrasse',
    houseNumber: '7',
    zip: '6300',
    location: 'Zug',
    country: { name: 'Switzerland', symbol: 'CH' },
    legalEntity: 'AG',
    ...overrides,
  };
}

function form(props: Partial<FormProps> = {}) {
  return (
    <OrganizationEditForm
      userDataId={props.userDataId ?? 88001}
      organization={props.organization ?? organization()}
      fields={props.fields ?? ALL_FIELDS}
      onSave={mockSave}
      onCancel={props.onCancel ?? jest.fn()}
    />
  );
}

function renderForm(props: Partial<FormProps> = {}) {
  const onCancel = props.onCancel ?? jest.fn();
  return { ...render(form({ ...props, onCancel })), onCancel };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function input(label: string): HTMLInputElement {
  return screen.getByLabelText(label) as HTMLInputElement;
}

function select(label: string): HTMLSelectElement {
  return screen.getByLabelText(label) as HTMLSelectElement;
}

function typeInto(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function fillChange(reason = 'Commercial register extract'): void {
  typeInto('name', 'DFX Swiss AG');
  typeInto('Reason', reason);
}

function saveButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Save' });
}

function saveForm(): void {
  fireEvent.submit(screen.getByTestId('organization-edit-form'));
}

describe('OrganizationEditForm', () => {
  beforeEach(() => {
    mockStaffName.name = 'Staff Example';
    mockStaffName.isLoading = false;
    mockStaffName.error = undefined;
    mockCountries = [
      { id: 1, symbol: 'CH', name: 'Switzerland' },
      { id: 2, symbol: 'DE', name: 'Germany' },
    ];
    mockSave.mockReset();
    mockSave.mockResolvedValue(undefined);
  });

  it('renders the current values and keeps Save disabled until something changes', () => {
    renderForm();

    expect(input('name').value).toBe('DFX AG');
    expect(input('street').value).toBe('Bahnhofstrasse');
    expect(input('houseNumber').value).toBe('7');
    expect(input('zip').value).toBe('6300');
    expect(input('location').value).toBe('Zug');
    expect(select('country').value).toBe('1');
    expect(screen.getByRole('option', { name: 'Germany' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'No country' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('legalEntity')).not.toBeInTheDocument();

    expect(saveButton()).toBeDisabled();
  });

  it('shows a field outside the given fields read only and never sends it', async () => {
    renderForm({ fields: COMPLIANCE_FIELDS });

    expect(input('name').value).toBe('DFX AG');
    expect(input('name').readOnly).toBe(true);
    expect(input('street').readOnly).toBe(false);
    // Each state carries only its own colours; Tailwind would not let the read-only grey win over bg-white.
    expect(input('name').className).toContain('bg-dfxGray-300');
    expect(input('name').className).not.toContain('bg-white');
    expect(input('street').className).toContain('bg-white');
    expect(input('street').className).not.toContain('bg-dfxGray-300');

    // A change event on the read-only name (which a person cannot type into) still never reaches the request.
    typeInto('name', 'Other AG');
    expect(input('name').value).toBe('DFX AG');
    typeInto('Reason', 'Commercial register extract');
    expect(saveButton()).toBeDisabled();

    typeInto('street', 'Neugasse');
    fireEvent.change(select('country'), { target: { value: '2' } });
    expect(saveButton()).toBeEnabled();
    saveForm();

    await waitFor(() =>
      expect(mockSave).toHaveBeenCalledWith(
        88001,
        { organizationStreet: 'Neugasse', organizationCountryId: 2 },
        'Commercial register extract',
      ),
    );
  });

  it('offers an empty country option only when the organization has no country', () => {
    renderForm({ organization: organization({ country: undefined }) });

    expect(select('country').value).toBe('');
    expect(screen.getByRole('option', { name: 'No country' })).toBeInTheDocument();

    fireEvent.change(select('country'), { target: { value: '2' } });
    expect(select('country').value).toBe('2');

    fireEvent.change(select('country'), { target: { value: '' } });
    expect(select('country').value).toBe('');
  });

  it('waits for the countries before showing the fields of an organization with a country', () => {
    mockCountries = [];
    const onCancel = jest.fn();
    renderForm({ onCancel });

    expect(screen.getByText('Loading countries…')).toBeInTheDocument();
    expect(screen.queryByLabelText('name')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('does not wait for the countries when the organization has no country', () => {
    mockCountries = [];
    renderForm({ organization: organization({ country: undefined }) });

    expect(screen.queryByText('Loading countries…')).not.toBeInTheDocument();
    expect(input('name').value).toBe('DFX AG');
  });

  it('disables Save without a verified staff name and explains why', () => {
    mockStaffName.name = undefined;
    renderForm();
    fillChange();

    expect(screen.getByTestId('error-hint')).toHaveTextContent(
      'Staff identification requires a verified name on this account.',
    );
    expect(saveButton()).toBeDisabled();
  });

  it('shows a staff-name load error instead of the missing hint', () => {
    mockStaffName.name = undefined;
    mockStaffName.error = 'HTTP 500';
    renderForm();

    expect(screen.getByTestId('error-hint')).toHaveTextContent('Could not load your verified name: HTTP 500');
  });

  it('disables Save while the staff name is loading and shows no hint then', () => {
    mockStaffName.isLoading = true;
    renderForm();
    fillChange();

    expect(saveButton()).toBeDisabled();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('requires a change and a non-empty reason to save', () => {
    renderForm();

    typeInto('Reason', 'why');
    expect(saveButton()).toBeDisabled();

    typeInto('zip', '6301');
    expect(saveButton()).toBeEnabled();

    typeInto('Reason', '   ');
    expect(saveButton()).toBeDisabled();
  });

  it('lists a validation error as soon as a field is cleared and disables Save', () => {
    renderForm();
    typeInto('name', '  ');
    typeInto('Reason', 'why');

    expect(screen.getByTestId('organization-edit-validation')).toHaveTextContent('name cannot be cleared');
    expect(saveButton()).toBeDisabled();
  });

  it('hands the changed fields and the country to one save with the trimmed reason', async () => {
    renderForm();

    typeInto('name', 'DFX Swiss AG');
    typeInto('location', 'Baar');
    fireEvent.change(select('country'), { target: { value: '2' } });
    typeInto('Reason', '  Commercial register extract  ');
    fireEvent.click(saveButton());

    await waitFor(() => expect(saveButton()).toBeEnabled());

    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockSave).toHaveBeenCalledWith(
      88001,
      { organizationName: 'DFX Swiss AG', organizationLocation: 'Baar', organizationCountryId: 2 },
      'Commercial register extract',
    );
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('explains a 404 from the operator mutation endpoint instead of the raw message', async () => {
    mockSave.mockRejectedValueOnce({ statusCode: 404, message: 'Not Found' });
    renderForm();
    fillChange();

    fireEvent.click(saveButton());

    expect(
      await screen.findByText('Editing organization data is not enabled on this environment yet.'),
    ).toBeInTheDocument();
    expect(input('name').value).toBe('DFX Swiss AG');
    expect(saveButton()).toBeEnabled();
  });

  it('shows the message of a refusal unchanged and keeps the values', async () => {
    mockSave.mockRejectedValueOnce({ statusCode: 403, message: 'Compliance is not allowed to update this value' });
    renderForm();
    fillChange();

    fireEvent.click(saveButton());

    expect(await screen.findByText('Compliance is not allowed to update this value')).toBeInTheDocument();
    expect(input('name').value).toBe('DFX Swiss AG');
  });

  it.each([['refused'], [undefined]])('uses a generic message for the rejection %p', async (reason) => {
    mockSave.mockRejectedValueOnce(reason);
    renderForm();
    fillChange();

    fireEvent.click(saveButton());

    expect(await screen.findByText('Failed to save the organization data')).toBeInTheDocument();
  });

  it('cancels without saving', () => {
    const onCancel = jest.fn();
    renderForm({ onCancel });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('saves once for two clicks and disables both controls while it runs', async () => {
    const deferred = createDeferred<void>();
    mockSave.mockReturnValue(deferred.promise);
    renderForm();
    fillChange();

    act(() => {
      fireEvent.click(saveButton());
      fireEvent.click(saveButton());
    });

    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });
    expect(saveButton()).toBeEnabled();
  });

  it('ignores a successful answer and a rejection after unmount', async () => {
    for (const settle of ['resolve', 'reject'] as const) {
      const deferred = createDeferred<void>();
      mockSave.mockReturnValue(deferred.promise);
      const { unmount } = renderForm();
      fillChange();
      fireEvent.click(saveButton());
      unmount();

      await act(async () => {
        if (settle === 'resolve') deferred.resolve();
        else deferred.reject(new Error('late'));
        await deferred.promise.catch(() => undefined);
      });

      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    }
  });

  it('keeps the next account free of the previous account answer', async () => {
    for (const settle of ['resolve', 'reject'] as const) {
      const deferred = createDeferred<void>();
      mockSave.mockReturnValue(deferred.promise);
      const { rerender, unmount } = render(form());
      fillChange();
      fireEvent.click(saveButton());

      rerender(form({ userDataId: 88002 }));
      await act(async () => {
        if (settle === 'resolve') deferred.resolve();
        else deferred.reject(new Error('late'));
        await deferred.promise.catch(() => undefined);
      });

      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('does not save a submit without the required inputs, a verified name or while the name loads', () => {
    const { rerender } = render(form());
    typeInto('Reason', 'why');
    saveForm();
    expect(mockSave).not.toHaveBeenCalled();

    mockStaffName.name = undefined;
    rerender(form());
    typeInto('name', 'DFX Swiss AG');
    saveForm();
    expect(mockSave).not.toHaveBeenCalled();

    mockStaffName.name = 'Staff Example';
    mockStaffName.isLoading = true;
    rerender(form());
    saveForm();
    expect(mockSave).not.toHaveBeenCalled();
  });
});
