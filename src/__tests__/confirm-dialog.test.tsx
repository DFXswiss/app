// ConfirmDialog: title, labels, the colour of the confirm button and the wrapping of long unbroken values.

jest.mock('@dfx.swiss/react-components', () => ({
  StyledButton: ({
    label,
    onClick,
    color,
    className,
  }: {
    label: string;
    onClick: () => void;
    color?: string;
    className?: string;
  }) => (
    <button type="button" data-color={color} className={className} onClick={onClick}>
      {label}
    </button>
  ),
  StyledButtonWidth: { FULL: 'full' },
  StyledButtonColor: { STURDY_WHITE: 'white', BLUE: 'blue', RED: 'red' },
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_key: string, value: string) => value }),
}));

const mockRootRef: { current: HTMLElement | null } = { current: null };

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: mockRootRef, modalRootRef: { current: null } }),
}));

beforeEach(() => {
  mockRootRef.current = document.body;
});

import { fireEvent, render, screen } from '@testing-library/react';
import { ConfirmDialog } from 'src/components/confirm-dialog';

describe('ConfirmDialog', () => {
  it('shows a blue confirm button with the default labels and no title', () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    render(<ConfirmDialog isOpen message="Go on?" onConfirm={onConfirm} onCancel={onCancel} />);

    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm' })).toHaveAttribute('data-color', 'blue');
    expect(screen.getByRole('button', { name: 'Confirm' })).not.toHaveClass('dfx-wallet-danger');

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('shows a red confirm button with its own labels for a destructive action', () => {
    render(
      <ConfirmDialog
        isOpen
        destructive
        title="Revoke?"
        message="It stops working."
        confirmLabel="Revoke"
        cancelLabel="Keep"
        onConfirm={jest.fn()}
        onCancel={jest.fn()}
      />,
    );

    expect(screen.getByRole('dialog', { name: 'Revoke?' })).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('heading', { name: 'Revoke?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revoke' })).toHaveAttribute('data-color', 'red');
    expect(screen.getByRole('button', { name: 'Revoke' })).toHaveClass('dfx-wallet-danger');
    expect(screen.getByRole('button', { name: 'Keep' })).toBeInTheDocument();
  });

  it('lets a long unbroken value wrap inside the dialog', () => {
    const fingerprint = 'SHA256:q3H7Vb2kTq9N0yJm4sXcW1zLr8Pf6EaGd5UuKo2iBhY';
    render(<ConfirmDialog isOpen message={fingerprint} onConfirm={jest.fn()} onCancel={jest.fn()} />);

    expect(screen.getByText(fingerprint)).toHaveClass('[overflow-wrap:anywhere]');
  });
});
