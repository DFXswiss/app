const mockStaffName: { name?: string; isLoading: boolean; error?: string } = {
  name: 'Staff Example',
  isLoading: false,
};
const mockMutateUserData = jest.fn();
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

jest.mock('src/hooks/user-data-operator-mutation.hook', () => ({
  useUserDataOperatorMutation: () => ({ mutateUserData: mockMutateUserData }),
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

interface FormProps {
  userDataId: number;
  organization: OrganizationDetail;
  onSaved: jest.Mock;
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
      onSaved={props.onSaved ?? jest.fn()}
      onCancel={props.onCancel ?? jest.fn()}
    />
  );
}

function renderForm(props: Partial<FormProps> = {}) {
  const onSaved = props.onSaved ?? jest.fn();
  const onCancel = props.onCancel ?? jest.fn();
  return { ...render(form({ ...props, onSaved, onCancel })), onSaved, onCancel };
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
    mockMutateUserData.mockReset();
    mockMutateUserData.mockResolvedValue(undefined);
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

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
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
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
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

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('requires a change and a non-empty reason to save', () => {
    renderForm();

    typeInto('Reason', 'why');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    typeInto('zip', '6301');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

    typeInto('Reason', '   ');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('lists a validation error as soon as a field is cleared and disables Save', () => {
    renderForm();
    typeInto('name', '  ');
    typeInto('Reason', 'why');

    expect(screen.getByTestId('organization-edit-validation')).toHaveTextContent('name cannot be cleared');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('saves the changed fields and the country in one operator mutation call with the trimmed reason', async () => {
    const onSaved = jest.fn();
    renderForm({ onSaved });

    typeInto('name', 'DFX Swiss AG');
    typeInto('location', 'Baar');
    fireEvent.change(select('country'), { target: { value: '2' } });
    typeInto('Reason', '  Commercial register extract  ');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));

    expect(mockMutateUserData).toHaveBeenCalledTimes(1);
    expect(mockMutateUserData).toHaveBeenCalledWith(
      88001,
      { organizationName: 'DFX Swiss AG', organizationLocation: 'Baar', organizationCountryId: 2 },
      'Commercial register extract',
    );
    expect(mockMutateUserData.mock.invocationCallOrder[0]).toBeLessThan(onSaved.mock.invocationCallOrder[0]);
  });

  it('explains a 404 from the operator mutation endpoint instead of the raw message', async () => {
    mockMutateUserData.mockRejectedValueOnce({ statusCode: 404, message: 'Not Found' });
    const onSaved = jest.fn();
    renderForm({ onSaved });
    fillChange();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText('Editing organization data is not enabled on this environment yet.'),
    ).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    expect(input('name').value).toBe('DFX Swiss AG');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('shows the API message of a refusal unchanged and keeps the values', async () => {
    mockMutateUserData.mockRejectedValueOnce({
      statusCode: 403,
      message: 'Compliance is not allowed to update this value',
    });
    const onSaved = jest.fn();
    renderForm({ onSaved });
    fillChange();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Compliance is not allowed to update this value')).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    expect(input('name').value).toBe('DFX Swiss AG');
  });

  it.each([['refused'], [undefined]])('uses a generic message for the rejection %p', async (reason) => {
    mockMutateUserData.mockRejectedValueOnce(reason);
    renderForm();
    fillChange();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Failed to save the organization data')).toBeInTheDocument();
  });

  it('cancels without saving', () => {
    const onCancel = jest.fn();
    renderForm({ onCancel });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(mockMutateUserData).not.toHaveBeenCalled();
  });

  it('saves once for two clicks and disables both controls while it runs', async () => {
    const deferred = createDeferred<void>();
    mockMutateUserData.mockReturnValue(deferred.promise);
    const onSaved = jest.fn();
    renderForm({ onSaved });
    fillChange();

    const save = screen.getByRole('button', { name: 'Save' });
    act(() => {
      fireEvent.click(save);
      fireEvent.click(save);
    });

    expect(mockMutateUserData).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it('ignores a successful answer and a rejection after unmount', async () => {
    for (const settle of ['resolve', 'reject'] as const) {
      const deferred = createDeferred<void>();
      mockMutateUserData.mockReturnValue(deferred.promise);
      const onSaved = jest.fn();
      const { unmount } = renderForm({ onSaved });
      fillChange();
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      unmount();

      await act(async () => {
        if (settle === 'resolve') deferred.resolve();
        else deferred.reject(new Error('late'));
        await deferred.promise.catch(() => undefined);
      });

      expect(onSaved).not.toHaveBeenCalled();
    }
  });

  it('drops a successful answer for the previous account', async () => {
    const deferred = createDeferred<void>();
    mockMutateUserData.mockReturnValue(deferred.promise);
    const onSaved = jest.fn();
    const { rerender } = render(form({ onSaved }));
    fillChange();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    rerender(form({ userDataId: 88002, onSaved }));
    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });

    expect(onSaved).not.toHaveBeenCalled();
  });

  it('drops a rejection for the previous account', async () => {
    const deferred = createDeferred<void>();
    mockMutateUserData.mockReturnValue(deferred.promise);
    const { rerender } = render(form());
    fillChange();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    rerender(form({ userDataId: 88002 }));
    await act(async () => {
      deferred.reject(new Error('late'));
      await deferred.promise.catch(() => undefined);
    });

    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('does not save a submit without the required inputs, a verified name or while the name loads', () => {
    const { rerender } = render(form());
    typeInto('Reason', 'why');
    saveForm();
    expect(mockMutateUserData).not.toHaveBeenCalled();

    mockStaffName.name = undefined;
    rerender(form());
    typeInto('name', 'DFX Swiss AG');
    saveForm();
    expect(mockMutateUserData).not.toHaveBeenCalled();

    mockStaffName.name = 'Staff Example';
    mockStaffName.isLoading = true;
    rerender(form());
    saveForm();
    expect(mockMutateUserData).not.toHaveBeenCalled();
  });
});
