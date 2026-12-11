import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MutableRefObject, ReactElement, ReactNode } from 'react';
import { Control, useController as mockUseController } from 'react-hook-form';
import { LimitRequestModal } from '../components/compliance/limit-request-modal';
import { STAFF_NAME_MISSING, staffNameLoadError } from '../components/compliance/staff-identity';
import { LayoutContextProvider } from '../contexts/layout.context';

const mockCreateLimitRequest = jest.fn();
const mockToBase64 = jest.fn();
const mockStaff: { name?: string; isLoading: boolean; error?: string } = { name: 'Rita', isLoading: false };

jest.mock('@dfx.swiss/react-components', () => ({
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledVerticalStack: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Form: ({ children, onSubmit }: { children: ReactNode; onSubmit: () => void }) => (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  ),
  StyledButton: ({
    label,
    onClick,
    disabled,
    isLoading,
  }: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
    isLoading?: boolean;
  }) => (
    <button type="button" disabled={disabled} data-loading={isLoading ? 'true' : undefined} onClick={onClick}>
      {label}
    </button>
  ),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key, translateError: (key: string) => key }),
}));

jest.mock('../hooks/compliance.hook', () => ({
  useCompliance: () => ({ createLimitRequest: mockCreateLimitRequest }),
}));

jest.mock('../hooks/staff-verified-name.hook', () => ({ useStaffVerifiedName: () => mockStaff }));

jest.mock('../util/utils', () => ({ toBase64: (file: File) => mockToBase64(file) }));

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MockFieldProps = { control: Control<any>; rules: Record<string, any>; name: string };

function MockField({ control, rules, name }: MockFieldProps): JSX.Element {
  const { field } = mockUseController({ control, name, rules: rules[name] });
  return <input aria-label={name} value={field.value ?? ''} onChange={(e) => field.onChange(e.target.value)} />;
}

function MockFileField({ control, rules }: Omit<MockFieldProps, 'name'>): JSX.Element {
  const { field } = mockUseController({ control, name: 'file', rules: rules.file });
  return (
    <>
      <button type="button" onClick={() => field.onChange(new File(['pdf'], 'proof.pdf', { type: 'application/pdf' }))}>
        choose pdf
      </button>
      <button type="button" onClick={() => field.onChange(new File(['x'], 'tool.exe', { type: 'application/x-exe' }))}>
        choose exe
      </button>
    </>
  );
}

// A stand-in for the real fields: one text input per field with the modal's own rules, and a file chooser.
jest.mock('../components/support-issue/limit-request-fields', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  LimitRequestFields: ({ control, rules }: { control: Control<any>; rules: Record<string, any> }) => (
    <>
      {['name', 'limit', 'investmentDate', 'fundOrigin', 'message'].map((name) => (
        <MockField key={name} control={control} rules={rules} name={name} />
      ))}
      <MockFileField control={control} rules={rules} />
    </>
  ),
}));

// The real Modal portals into the layout root, as in the app.
function renderInLayout(ui: ReactElement): void {
  const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
  const empty: MutableRefObject<HTMLDivElement | null> = { current: null };
  render(
    <>
      <div ref={rootRef} />
      <LayoutContextProvider modalRootRef={empty} scrollRef={empty} rootRef={rootRef}>
        {ui}
      </LayoutContextProvider>
    </>,
  );
}

function fill(values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values)) {
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  }
}

const VALID = { limit: '100000', investmentDate: 'Now', fundOrigin: 'Savings', message: 'Salary' };

function save(): HTMLElement {
  return screen.getByRole('button', { name: 'Save' });
}

describe('LimitRequestModal', () => {
  beforeEach(() => {
    mockCreateLimitRequest.mockReset();
    mockToBase64.mockReset().mockResolvedValue('base64-pdf');
    mockStaff.name = 'Rita';
    mockStaff.isLoading = false;
    mockStaff.error = undefined;
  });

  it('renders nothing while closed', () => {
    renderInLayout(<LimitRequestModal isOpen={false} userDataId={5} onClose={jest.fn()} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens as a named dialog with the default name and the signature, and closes from every way back', () => {
    const onClose = jest.fn();
    renderInLayout(<LimitRequestModal isOpen userDataId={5} defaultName="Max Muster" onClose={onClose} />);

    const dialog = screen.getByRole('dialog', { name: 'Limit increase request' });
    expect(dialog).toHaveClass('bg-white');
    expect(screen.getByRole('heading', { name: 'Limit increase request' })).toBeInTheDocument();
    expect(screen.getByLabelText('name')).toHaveValue('Max Muster');
    expect(screen.getByText('Rita')).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('modal-close'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(screen.getByTestId('modal-backdrop'));
    fireEvent.click(screen.getByTestId('modal-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(4);
  });

  it('shows a placeholder for the signature while it loads', () => {
    mockStaff.name = undefined;
    mockStaff.isLoading = true;
    renderInLayout(<LimitRequestModal isOpen userDataId={5} onClose={jest.fn()} />);
    expect(screen.getByText('…')).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it.each([
    [undefined, STAFF_NAME_MISSING],
    ['timeout', staffNameLoadError('timeout')],
  ])('names a missing signature (load error %s)', (error, hint) => {
    mockStaff.name = undefined;
    mockStaff.error = error;
    renderInLayout(<LimitRequestModal isOpen userDataId={5} onClose={jest.fn()} />);
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByTestId('error-hint')).toHaveTextContent(hint);
  });

  it('refuses a submit without a signature', async () => {
    mockStaff.name = undefined;
    renderInLayout(<LimitRequestModal isOpen userDataId={5} defaultName="Max" onClose={jest.fn()} />);
    fill(VALID);
    await waitFor(() => expect(save()).toBeDisabled());

    fireEvent.submit(screen.getByLabelText('name').closest('form') as HTMLFormElement);
    expect(await screen.findByText('Signature is required')).toBeInTheDocument();
    expect(mockCreateLimitRequest).not.toHaveBeenCalled();
  });

  it('keeps Save disabled for a message over 4000 characters and a file of another type', async () => {
    renderInLayout(<LimitRequestModal isOpen userDataId={5} defaultName="Max" onClose={jest.fn()} />);
    fill({ ...VALID, message: 'x'.repeat(4001) });
    await waitFor(() => expect(save()).toBeDisabled());

    fill({ message: 'Salary' });
    await waitFor(() => expect(save()).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: 'choose exe' }));
    await waitFor(() => expect(save()).toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'choose pdf' }));
    await waitFor(() => expect(save()).toBeEnabled());
  });

  it('creates the request with the file, reports it and closes', async () => {
    mockCreateLimitRequest.mockResolvedValue(undefined);
    const onClose = jest.fn();
    const onCreated = jest.fn();
    renderInLayout(
      <LimitRequestModal isOpen userDataId={5} defaultName="Max" onClose={onClose} onCreated={onCreated} />,
    );
    fill(VALID);
    fireEvent.click(screen.getByRole('button', { name: 'choose pdf' }));
    await waitFor(() => expect(save()).toBeEnabled());

    await act(async () => fireEvent.click(save()));
    expect(mockCreateLimitRequest).toHaveBeenCalledWith(5, {
      author: 'Rita',
      name: 'Max',
      message: 'Salary',
      limit: '100000',
      investmentDate: 'Now',
      fundOrigin: 'Savings',
      file: 'base64-pdf',
      fileName: 'proof.pdf',
    });
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('creates the request without a file and without onCreated', async () => {
    mockCreateLimitRequest.mockResolvedValue(undefined);
    const onClose = jest.fn();
    renderInLayout(<LimitRequestModal isOpen userDataId={5} defaultName="Max" onClose={onClose} />);
    fill(VALID);
    await waitFor(() => expect(save()).toBeEnabled());

    await act(async () => fireEvent.click(save()));
    expect(mockCreateLimitRequest).toHaveBeenCalledWith(5, expect.objectContaining({ file: undefined, fileName: undefined }));
    expect(mockToBase64).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ message: 'Limit too high' }, 'Limit too high'],
    [{}, 'Unknown error'],
  ])('shows the API error %j and stays open', async (failure, text) => {
    mockCreateLimitRequest.mockRejectedValue(failure);
    const onClose = jest.fn();
    renderInLayout(<LimitRequestModal isOpen userDataId={5} defaultName="Max" onClose={onClose} />);
    fill(VALID);
    await waitFor(() => expect(save()).toBeEnabled());

    await act(async () => fireEvent.click(save()));
    expect(screen.getByTestId('error-hint')).toHaveTextContent(text);
    expect(save()).not.toHaveAttribute('data-loading');
    expect(onClose).not.toHaveBeenCalled();
  });
});
