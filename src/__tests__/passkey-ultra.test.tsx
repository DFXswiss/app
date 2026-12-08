import { fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyUltra from '../components/home/wallet/passkey-ultra';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

function click(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

describe('PasskeyUltra', () => {
  it('explains the 2-of-3 model and who signs what', () => {
    render(<PasskeyUltra />);

    const intro = screen.getByTestId('passkey-ultra-intro');
    expect(within(intro).getByRole('heading', { name: 'A separate high-security wallet' })).toBeInTheDocument();
    expect(within(intro).getByText(/separate wallet for Bitcoin and Ethereum/)).toBeInTheDocument();
    const keys = within(intro).getByRole('list', { name: 'The three keys' });
    expect(within(keys).getAllByRole('listitem').map((key) => key.textContent)).toEqual([
      'Your key 1',
      'Your key 2',
      'DFX key',
    ]);
    expect(within(intro).getByText(/Any two of them are needed to move funds/)).toBeInTheDocument();
    expect(within(intro).getByRole('heading', { name: 'Who signs what' })).toBeInTheDocument();
    expect(within(intro).getByText('Receiving needs no signature.', { exact: false })).toBeInTheDocument();
    expect(within(intro).getByText('Both of your own keys sign. DFX does not sign transfers.')).toBeInTheDocument();
    expect(
      within(intro).getByText(
        'One of your keys signs together with DFX. DFX co-signs only a sale paid out to your own bank account.',
      ),
    ).toBeInTheDocument();
  });

  it('chooses the recommended setup with two hardware wallets', () => {
    render(<PasskeyUltra />);
    click('Choose your setup');

    const setups = screen.getByRole('radiogroup', { name: 'Choose your setup' });
    const [recommended, alternative] = within(setups).getAllByRole('radio');
    expect(recommended).toHaveTextContent('DFX key + two hardware wallets');
    expect(recommended).toHaveTextContent('Recommended');
    expect(recommended).toHaveTextContent('Two devices from the same maker are allowed too.');
    expect(recommended).not.toHaveTextContent('recommended maximum security standard');
    expect(alternative).toHaveTextContent('DFX key + one hardware wallet + your passkey wallet');
    expect(alternative).not.toHaveTextContent('Recommended');
    expect(alternative).toHaveTextContent('This setup does not meet the recommended maximum security standard.');
    expect(recommended).toHaveAttribute('aria-checked', 'false');
    expect(alternative).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    fireEvent.click(recommended);
    expect(screen.getByRole('radio', { name: /two hardware wallets/ })).toHaveAttribute('aria-checked', 'true');
    click('Continue');

    const summary = screen.getByTestId('passkey-ultra-summary');
    expect(within(summary).getByText('DFX key + two hardware wallets')).toBeInTheDocument();
    expect(within(summary).queryByRole('note')).not.toBeInTheDocument();
    expect(within(summary).getAllByRole('listitem').map((key) => key.textContent)).toEqual([
      'Hardware wallet 1 (Ledger, Trezor or BitBox)',
      'Hardware wallet 2 (Ledger, Trezor or BitBox)',
      'DFX key',
    ]);
    expect(within(summary).getByText('Activating DFX Ultra is not available yet.')).toBeInTheDocument();
    expect(within(summary).getByRole('button', { name: 'Activate DFX Ultra' })).toBeDisabled();
  });

  it('marks the passkey setup as below the recommended standard and lets the customer change it', () => {
    render(<PasskeyUltra />);
    click('Choose your setup');
    fireEvent.click(screen.getByRole('radio', { name: /your passkey wallet/ }));
    click('Continue');

    const summary = screen.getByTestId('passkey-ultra-summary');
    expect(within(summary).getByRole('note')).toHaveTextContent(
      'This setup does not meet the recommended maximum security standard.',
    );
    expect(within(summary).getAllByRole('listitem').map((key) => key.textContent)).toEqual([
      'Hardware wallet (Ledger, Trezor or BitBox)',
      'Your passkey wallet',
      'DFX key',
    ]);

    click('Change setup');
    expect(screen.getByRole('radio', { name: /your passkey wallet/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('has every text in German, French and Italian', () => {
    const texts = [
      'DFX Ultra',
      'High-security wallet with 2 of 3 keys',
      'A separate high-security wallet',
      'Who signs what',
      'Choose your setup',
      'Recommended',
      'This setup does not meet the recommended maximum security standard.',
      'Activating DFX Ultra is not available yet.',
      'Activate DFX Ultra',
      'Change setup',
    ];
    for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
      const home = messages as Record<string, string>;
      for (const text of texts) {
        expect(typeof home[text]).toBe('string');
        expect(home[text].trim()).not.toBe('');
        if (text !== 'DFX Ultra') expect(home[text]).not.toBe(text);
      }
    }
  });
});
