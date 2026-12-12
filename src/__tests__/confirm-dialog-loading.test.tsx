// Direct test: ConfirmDialog blocks Escape/backdrop while isLoading is true.

const mockRootRef: { current: HTMLElement | null } = { current: null };

jest.mock('@dfx.swiss/react-components', () => ({
  StyledButton: ({ label, onClick, disabled, isLoading }: any) => (
    <button type="button" onClick={onClick} disabled={disabled || isLoading}>
      {label}
    </button>
  ),
  StyledButtonWidth: { FULL: 'full' },
  StyledButtonColor: { STURDY_WHITE: 'white', BLUE: 'blue', RED: 'red' },
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_key: string, value: string) => value,
  }),
}));

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({
    rootRef: mockRootRef,
    modalRootRef: { current: null },
  }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { ConfirmDialog } from 'src/components/confirm-dialog';

const mockOnCancel = jest.fn();

beforeEach(() => {
  mockRootRef.current = document.body;
  jest.clearAllMocks();
});

describe('ConfirmDialog loading close handling', () => {
  it('ignores escape while a request is running', () => {
    render(
      <ConfirmDialog
        isOpen={true}
        title="Test title"
        message="Test message"
        isLoading={true}
        onConfirm={jest.fn()}
        onCancel={mockOnCancel}
      />,
    );

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(mockOnCancel).not.toHaveBeenCalled();
  });

  it('ignores a backdrop click while a request is running', () => {
    render(
      <ConfirmDialog
        isOpen={true}
        title="Test title"
        message="Test message"
        isLoading={true}
        onConfirm={jest.fn()}
        onCancel={mockOnCancel}
      />,
    );

    const backdrop = document.querySelector('.fixed.inset-0') as HTMLElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);

    expect(mockOnCancel).not.toHaveBeenCalled();
  });

  it('closes on escape and backdrop click when idle', () => {
    render(
      <ConfirmDialog
        isOpen={true}
        title="Test title"
        message="Test message"
        onConfirm={jest.fn()}
        onCancel={mockOnCancel}
      />,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    const backdrop = document.querySelector('.fixed.inset-0') as HTMLElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);

    expect(mockOnCancel).toHaveBeenCalledTimes(2);
  });
});

describe('ConfirmDialog content and confirm state', () => {
  it('shows the message alone and the default labels when it has no content and no title', () => {
    const onConfirm = jest.fn();
    render(<ConfirmDialog isOpen={true} message="Plain message" onConfirm={onConfirm} onCancel={mockOnCancel} />);

    expect(screen.getByText('Plain message')).toHaveClass('mb-6');
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
  });

  it('renders its content below the message and uses the given labels', () => {
    render(
      <ConfirmDialog
        isOpen={true}
        message="Message with content"
        confirmLabel="Apply"
        cancelLabel="Back"
        destructive
        onConfirm={jest.fn()}
        onCancel={mockOnCancel}
      >
        <span>Extra content</span>
      </ConfirmDialog>,
    );

    expect(screen.getByText('Message with content')).toHaveClass('mb-3');
    expect(screen.getByText('Extra content')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
  });

  it('disables confirm while confirmDisabled is set and keeps cancel usable', () => {
    const onConfirm = jest.fn();
    render(
      <ConfirmDialog
        isOpen={true}
        message="Pick first"
        confirmDisabled
        onConfirm={onConfirm}
        onCancel={mockOnCancel}
      />,
    );

    const confirm = screen.getByRole('button', { name: 'Confirm' });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });
});
