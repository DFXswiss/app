// MailEdit: the form that sets the first mail address of an account. The `mail` of a link only pre-fills the field
// (SEC-082); the address is sent only after the customer saves and confirms it.

const mockUpdateMail = jest.fn();
const mockHandleMergedError = jest.fn();
let mockAppParams: { mail?: string } = {};
let mockIsUserUpdating = false;

jest.mock('@dfx.swiss/react', () => ({
  Utils: {
    createRules: (rules: Record<string, any>) =>
      Object.fromEntries(
        Object.entries(rules).map(([key, value]) => [
          key,
          (Array.isArray(value) ? value : [value])
            .filter(Boolean)
            .reduce((previous: object, current: object) => ({ ...previous, ...current }), {}),
        ]),
      ),
  },
  Validations: {
    get Required() {
      return { required: { value: true, message: 'required' } };
    },
    get Mail() {
      return { validate: (value?: string) => !value || value.includes('@') || 'mail' };
    },
  },
  useUserContext: () => ({ updateMail: mockUpdateMail, isUserUpdating: mockIsUserUpdating }),
}));

jest.mock('@dfx.swiss/react-components', () => {
  // babel-plugin-jest-hoist runs this factory before file imports.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');

  function enrich(children: any, form: any): any {
    return React.Children.map(children, (child: any) => {
      if (!React.isValidElement(child)) return child;
      const props: any = child.props;
      const nested = enrich(props.children, form);
      if (!props.name) return React.cloneElement(child, { children: nested });
      return React.cloneElement(child, { control: form.control, rules: form.rules?.[props.name], children: nested });
    });
  }

  return {
    Form: ({ children, ...form }: any) => React.createElement('form', null, enrich(children, form)),
    IconColor: { RED: 'red', BLUE: 'blue' },
    StyledInput: ({ control, name, rules }: any) =>
      React.createElement(Controller, {
        control,
        name,
        rules,
        render: ({ field }: any) =>
          React.createElement('input', {
            'data-testid': name,
            value: field.value ?? '',
            onBlur: field.onBlur,
            onChange: (event: any) => field.onChange(event.target.value),
          }),
      }),
    StyledButton: ({ label, onClick, disabled, isLoading }: any) =>
      React.createElement('button', { type: 'button', onClick, disabled: disabled || isLoading }, label),
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
    StyledButtonWidth: { FULL: 'full', MIN: 'min' },
    StyledHorizontalStack: ({ children }: any) => React.createElement('div', null, children),
    StyledVerticalStack: ({ children }: any) => React.createElement('div', null, children),
    StyledInfoText: ({ children, iconColor }: any) =>
      React.createElement('p', { 'data-testid': 'info-text', 'data-color': iconColor }, children),
  };
});

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
    translateError: (key: string) => key,
  }),
}));

jest.mock('../hooks/merged-account.hook', () => ({
  useMergedAccount: () => ({ handleMergedError: mockHandleMergedError }),
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => mockAppParams,
}));

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MailEdit, MailEditInfoTextPlacement } from '../components/edit/mail.edit';
import { AccountErrorCode } from '../util/account-error-code';

async function type(value: string) {
  await act(async () => {
    fireEvent.change(screen.getByTestId('email'), { target: { value } });
    fireEvent.blur(screen.getByTestId('email'));
  });
}

async function click(label: string) {
  await waitFor(() => expect(screen.getByRole('button', { name: label })).toBeEnabled());
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: label }));
  });
}

describe('MailEdit', () => {
  const onSubmit = jest.fn();
  const onCancel = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockAppParams = {};
    mockIsUserUpdating = false;
    mockHandleMergedError.mockReturnValue(false);
    mockUpdateMail.mockResolvedValue(undefined);
  });

  describe('mail of the link (SEC-082)', () => {
    it('pre-fills the field and sends the address only after save and confirmation', async () => {
      mockAppParams = { mail: '  link@example.com ' };
      render(<MailEdit onSubmit={onSubmit} />);

      expect(screen.getByTestId('email')).toHaveValue('link@example.com');
      expect(mockUpdateMail).not.toHaveBeenCalled();

      await click('Save');
      expect(screen.getByText('link@example.com')).toBeInTheDocument();
      expect(mockUpdateMail).not.toHaveBeenCalled();

      await click('Confirm');
      expect(mockUpdateMail).toHaveBeenCalledWith('link@example.com');
      expect(onSubmit).toHaveBeenCalledWith('link@example.com');
    });

    it('starts with an empty field for a blank mail of the link', () => {
      mockAppParams = { mail: '  ' };
      render(<MailEdit onSubmit={onSubmit} />);

      expect(screen.getByTestId('email')).toHaveValue('');
    });
  });

  it('shows the info text above or below the field and offers cancel', async () => {
    const { rerender } = render(
      <MailEdit onSubmit={onSubmit} onCancel={onCancel} showCancelButton infoText="Above" hideLabels />,
    );
    expect(screen.getByTestId('info-text')).toHaveTextContent('Above');
    expect(screen.getByTestId('info-text')).toHaveAttribute('data-color', 'red');

    rerender(
      <MailEdit
        onSubmit={onSubmit}
        infoText="Below"
        infoTextIconColor={'blue' as never}
        infoTextPlacement={MailEditInfoTextPlacement.BELOW_INPUT}
      />,
    );
    expect(screen.getByTestId('info-text')).toHaveTextContent('Below');
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();

    rerender(<MailEdit onSubmit={onSubmit} onCancel={onCancel} showCancelButton />);
    expect(screen.queryByTestId('info-text')).not.toBeInTheDocument();
    await click('Cancel');
    expect(onCancel).toHaveBeenCalled();

    rerender(<MailEdit onSubmit={onSubmit} showCancelButton />);
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('finishes an optional form without an address', async () => {
    render(<MailEdit onSubmit={onSubmit} isOptional />);

    await click('Finish');

    expect(onSubmit).toHaveBeenCalledWith(undefined);
    expect(mockUpdateMail).not.toHaveBeenCalled();
  });

  it('lets the customer change the address on the confirmation', async () => {
    render(<MailEdit onSubmit={onSubmit} />);
    await type('first@example.com');
    await click('Save');

    await click('Change');

    expect(screen.getByTestId('email')).toHaveValue('first@example.com');
  });

  // The shared first-mail hook (first-mail.hook.ts) recognises a merged account by the API's own signal (401 with
  // switchToCode) and leaves it to the merge handling, which leads to the KYC of the master account.
  it('leaves a merged account to the merge handling', async () => {
    const merged = { statusCode: 401, switchToCode: 'master-code', message: 'merged' };
    mockUpdateMail.mockRejectedValue(merged);
    mockHandleMergedError.mockReturnValue(true);
    render(<MailEdit onSubmit={onSubmit} />);
    await type('merged@example.com');
    await click('Save');
    await click('Confirm');

    expect(mockHandleMergedError).toHaveBeenCalledWith(merged);
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows a 401 without a merged account as an error, without the merge handling', async () => {
    mockUpdateMail.mockRejectedValue({ statusCode: 401, message: 'Session expired' });
    render(<MailEdit onSubmit={onSubmit} />);
    await type('expired@example.com');
    await click('Save');
    await click('Confirm');

    expect(mockHandleMergedError).not.toHaveBeenCalled();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Session expired');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('explains a sent merge mail', async () => {
    mockUpdateMail.mockRejectedValue({
      statusCode: 409,
      code: AccountErrorCode.ACCOUNT_MERGE_REQUESTED,
      message: 'Account already exists - account merge request sent',
    });
    render(<MailEdit onSubmit={onSubmit} />);
    await type('existing@example.com');
    await click('Save');
    await click('Confirm');

    expect(screen.getByText(/already have an account with DFX/)).toBeInTheDocument();
    await click('OK');
    expect(onSubmit).toHaveBeenCalledWith();
  });

  // Another account has the address and cannot be merged (code ACCOUNT_EXISTS): this step behaves as it did before the
  // code was read, showing the DFX API's message on the confirmation, where Change leads to another address.
  it('shows the message of an address that belongs to another account that cannot be merged', async () => {
    mockUpdateMail.mockRejectedValue({ statusCode: 409, code: 'ACCOUNT_EXISTS', message: 'Account already exists' });
    render(<MailEdit onSubmit={onSubmit} />);
    await type('taken@example.com');
    await click('Save');
    await click('Confirm');

    expect(screen.getByTestId('error-hint')).toHaveTextContent('Account already exists');
    expect(screen.queryByText(/already have an account with DFX/)).not.toBeInTheDocument();
    expect(screen.queryByText(/already has an email address/)).not.toBeInTheDocument();
    expect(mockHandleMergedError).not.toHaveBeenCalled();
    await click('Change');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('email')).toHaveValue('taken@example.com');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('explains that an existing address is changed in the account settings', async () => {
    mockUpdateMail.mockRejectedValue({ statusCode: 403, code: 'TFA_REQUIRED' });
    render(<MailEdit onSubmit={onSubmit} />);
    await type('second@example.com');
    await click('Save');
    await click('Confirm');

    expect(screen.getByText(/already has an email address/)).toBeInTheDocument();
    await click('OK');
    expect(onSubmit).toHaveBeenCalledWith();
  });

  it.each([
    [
      { statusCode: 409, code: AccountErrorCode.ACCOUNT_EXISTS, message: 'Account already exists' },
      'Account already exists',
    ],
    // the merge message without its code is no merge answer: it is shown like any other error
    [
      { statusCode: 409, message: 'Account already exists - account merge request sent' },
      'Account already exists - account merge request sent',
    ],
    [{ statusCode: 409 }, undefined],
    [{ statusCode: 400, message: 'Invalid mail' }, 'Invalid mail'],
  ])('shows other errors on the confirmation and clears them on change (%j)', async (apiError, message) => {
    mockUpdateMail.mockRejectedValue(apiError);
    render(<MailEdit onSubmit={onSubmit} />);
    await type('error@example.com');
    await click('Save');
    await click('Confirm');

    if (message) {
      expect(screen.getByTestId('error-hint')).toHaveTextContent(message);
    } else {
      expect(screen.queryByText(/already have an account/)).not.toBeInTheDocument();
    }
    await click('Change');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows the saving state while the user is updating', () => {
    mockIsUserUpdating = true;
    render(<MailEdit onSubmit={onSubmit} />);

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});
