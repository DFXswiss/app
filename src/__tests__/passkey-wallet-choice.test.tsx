import { fireEvent, render, screen } from '@testing-library/react';
import { WalletChoice } from '../components/home/wallet/passkey-wallet-choice';

// The row of the wallet selection that the login choices and the hardware wallet page share.
describe('WalletChoice', () => {
  it('shows the icon, the name and the arrow of a choice that can be taken, and passes the click on', () => {
    const onClick = jest.fn();
    const { container } = render(
      <WalletChoice data-testid="choice" icon={<i data-icon="" />} label="Ledger" onClick={onClick} />,
    );

    const choice = screen.getByRole('button', { name: 'Ledger' });
    expect(choice).toBe(screen.getByTestId('choice'));
    expect(choice).toHaveAttribute('type', 'button');
    expect(choice).toBeEnabled();
    expect(container.querySelector('.dfx-wallet-auth-choice-icon')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('.dfx-wallet-auth-choice-icon [data-icon]')).not.toBeNull();
    expect(container.querySelector('.dfx-wallet-auth-choice-label strong')).toHaveTextContent('Ledger');
    expect(container.querySelector('.dfx-wallet-auth-choice-label small')).toBeNull();
    expect(container.querySelector('.dfx-wallet-auth-choice-arrow')).toHaveTextContent('›');
    fireEvent.click(choice);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('shows the note under the name', () => {
    const { container } = render(<WalletChoice icon={null} label="BitBox02" note="Not available in this browser" />);

    expect(container.querySelector('.dfx-wallet-auth-choice-label small')).toHaveTextContent(
      'Not available in this browser',
    );
    expect(screen.getByRole('button')).toHaveAccessibleName(/^BitBox02\s*Not available in this browser$/);
  });

  it('shows no arrow on a choice that cannot be taken', () => {
    const onClick = jest.fn();
    const { container } = render(
      <WalletChoice icon={null} label="Cake" note="Coming Soon" disabled onClick={onClick} />,
    );

    expect(screen.getByRole('button')).toBeDisabled();
    expect(container.querySelector('.dfx-wallet-auth-choice-arrow')).toBeNull();
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });
});
