jest.mock('@dfx.swiss/react', () => ({}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledButton: ({
    label,
    className,
    onClick,
    isLoading,
  }: {
    label: string;
    className?: string;
    onClick?: () => void;
    isLoading?: boolean;
  }) => (
    <button type="button" className={className} onClick={onClick} data-is-loading={String(!!isLoading)}>
      {label}
    </button>
  ),
  StyledButtonColor: { STURDY_WHITE: 'white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledHorizontalStack: ({ children }: { children: JSX.Element[] }) => <div>{children}</div>,
  StyledVerticalStack: ({ children }: { children: JSX.Element[] }) => <div>{children}</div>,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div>{message}</div>,
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfirmationOverlay } from 'src/components/overlay/confirmation-overlay';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('ConfirmationOverlay', () => {
  const props = {
    cancelLabel: 'Cancel',
    confirmLabel: 'Continue',
    onCancel: jest.fn(),
    onConfirm: jest.fn().mockResolvedValue(undefined),
  };

  it('marks only destructive confirmations as wallet danger actions', () => {
    const view = render(<ConfirmationOverlay {...props} />);

    expect(screen.getByRole('button', { name: 'Continue' })).not.toHaveClass('dfx-wallet-danger');

    view.rerender(<ConfirmationOverlay {...props} destructive />);

    expect(screen.getByRole('button', { name: 'Continue' })).toHaveClass('dfx-wallet-danger');
  });

  it('renders the message and custom message content', () => {
    render(<ConfirmationOverlay {...props} message="Please confirm" messageContent={<span>More context</span>} />);

    expect(screen.getByText('Please confirm')).toBeVisible();
    expect(screen.getByText('More context')).toBeVisible();
  });

  it('calls onCancel', () => {
    const onCancel = jest.fn();
    render(<ConfirmationOverlay {...props} onCancel={onCancel} />);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('calls onConfirm and keeps the confirm button loading until the promise settles', async () => {
    const deferred = createDeferred<void>();
    const onConfirm = jest.fn().mockReturnValue(deferred.promise);
    render(<ConfirmationOverlay {...props} onConfirm={onConfirm} />);
    const confirmButton = screen.getByRole('button', { name: 'Continue' });

    fireEvent.click(confirmButton);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(confirmButton).toHaveAttribute('data-is-loading', 'true');

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });
    await waitFor(() => expect(confirmButton).toHaveAttribute('data-is-loading', 'false'));
  });

  it('shows the rejection message and clears it after a later successful confirm', async () => {
    const onConfirm = jest.fn().mockRejectedValueOnce({ message: 'x' }).mockResolvedValueOnce(undefined);
    render(<ConfirmationOverlay {...props} onConfirm={onConfirm} />);
    const confirmButton = screen.getByRole('button', { name: 'Continue' });

    fireEvent.click(confirmButton);
    expect(await screen.findByText('x')).toBeVisible();

    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(screen.queryByText('x')).not.toBeInTheDocument();
      expect(confirmButton).toHaveAttribute('data-is-loading', 'false');
    });
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('shows an unknown error when a rejection has no message', async () => {
    render(<ConfirmationOverlay {...props} onConfirm={jest.fn().mockRejectedValue({})} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Unknown error')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Continue' })).toHaveAttribute('data-is-loading', 'false'),
    );
  });
});
