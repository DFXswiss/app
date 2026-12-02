import { fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyAddressBook from '../components/home/wallet/passkey-address-book';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

describe('PasskeyAddressBook', () => {
  it('shows the empty state and closes the dialog', () => {
    const onClose = jest.fn();
    render(<PasskeyAddressBook entries={[]} onClose={onClose} onSelect={jest.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Address book' });
    expect(within(dialog).getByText('No saved addresses yet.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders saved entries with shortened addresses and selects the exact address', () => {
    const onSelect = jest.fn();
    const address = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080';
    render(
      <PasskeyAddressBook
        entries={[
          { name: 'Anna', address },
          { name: 'Cold Storage', address: 'bcrt1q000000000000000000000000000000000000000' },
          { name: 'Short address', address: 'bcrt1qanna' },
        ]}
        onClose={jest.fn()}
        onSelect={onSelect}
      />,
    );
    expect(screen.getByText('Anna')).toBeInTheDocument();
    expect(screen.getByText('bcrt1qw508…7kygt080')).toBeInTheDocument();
    expect(screen.getByText('bcrt1qanna')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Anna/ }));
    expect(onSelect).toHaveBeenCalledWith(address);
  });
});
