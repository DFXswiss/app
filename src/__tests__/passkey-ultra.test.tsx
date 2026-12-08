import { fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyUltra from '../components/home/wallet/passkey-ultra';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

function click(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

function setups(): HTMLElement[] {
  return within(screen.getByRole('group', { name: 'Choose your setup' })).getAllByRole('button');
}

describe('PasskeyUltra', () => {
  it('explains the 2-of-3 model and who signs what', () => {
    render(<PasskeyUltra />);

    const intro = screen.getByTestId('passkey-ultra-intro');
    expect(within(intro).getByRole('heading', { name: 'A separate high-security wallet' })).not.toHaveFocus();
    expect(
      within(intro).getByText(
        /separate high-security wallet for Bitcoin and Ethereum\. Your passkey wallet stays as it is\./,
      ),
    ).toBeInTheDocument();
    const keys = within(intro).getByRole('list', { name: 'The three keys' });
    expect(
      within(keys)
        .getAllByRole('listitem')
        .map((key) => key.textContent),
    ).toEqual(['Your key 1', 'Your key 2', 'DFX key']);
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

  it('chooses the recommended setup with two hardware wallets and moves the focus to each new step', () => {
    render(<PasskeyUltra />);
    click('Choose your setup');
    expect(screen.getByRole('heading', { name: 'Choose your setup' })).toHaveFocus();

    const [recommended, alternative] = setups();
    expect(recommended).toHaveTextContent('DFX key + two hardware wallets');
    expect(recommended).toHaveTextContent('Recommended');
    expect(recommended).toHaveTextContent('Two devices from the same maker are allowed too.');
    expect(recommended).not.toHaveTextContent('recommended maximum security standard');
    expect(alternative).toHaveTextContent('DFX key + one hardware wallet + your passkey wallet');
    expect(alternative).not.toHaveTextContent('Recommended');
    expect(alternative).toHaveTextContent('This setup does not meet the recommended maximum security standard.');
    expect(recommended).toHaveAttribute('aria-pressed', 'false');
    expect(alternative).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    fireEvent.click(recommended);
    expect(setups()[0]).toHaveAttribute('aria-pressed', 'true');
    expect(setups()[1]).toHaveAttribute('aria-pressed', 'false');
    click('Continue');

    const summary = screen.getByTestId('passkey-ultra-summary');
    expect(within(summary).getByRole('heading', { name: 'Your setup' })).toHaveFocus();
    expect(within(summary).getByText('DFX key + two hardware wallets')).toBeInTheDocument();
    expect(within(summary).queryByRole('note')).not.toBeInTheDocument();
    expect(
      within(summary)
        .getAllByRole('listitem')
        .map((key) => key.textContent),
    ).toEqual([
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
    fireEvent.click(setups()[1]);
    click('Continue');

    const summary = screen.getByTestId('passkey-ultra-summary');
    expect(within(summary).getByRole('note')).toHaveTextContent(
      'This setup does not meet the recommended maximum security standard.',
    );
    expect(
      within(summary)
        .getAllByRole('listitem')
        .map((key) => key.textContent),
    ).toEqual(['Hardware wallet (Ledger, Trezor or BitBox)', 'Your passkey wallet', 'DFX key']);

    click('Change setup');
    expect(screen.getByRole('heading', { name: 'Choose your setup' })).toHaveFocus();
    expect(setups()[1]).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('walks Back of the page through the steps and leaves Ultra only from the explanation', () => {
    const onBack = jest.fn();
    render(
      <PasskeyWalletPage title="DFX Ultra" onBack={onBack}>
        <PasskeyUltra />
      </PasskeyWalletPage>,
    );
    click('Choose your setup');
    fireEvent.click(setups()[1]);
    click('Continue');
    expect(screen.getByTestId('passkey-ultra-summary')).toBeInTheDocument();

    click('Back');
    expect(screen.getByRole('heading', { name: 'Choose your setup' })).toHaveFocus();
    expect(setups()[1]).toHaveAttribute('aria-pressed', 'true');
    click('Back');
    expect(screen.getByTestId('passkey-ultra-intro')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'A separate high-security wallet' })).toHaveFocus();
    expect(onBack).not.toHaveBeenCalled();

    click('Back');
    expect(onBack).toHaveBeenCalledTimes(1);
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

  it('names a hardware wallet with the word the catalogs already use for it', () => {
    const keys = [
      'DFX key + two hardware wallets',
      'Hardware wallet 1 (Ledger, Trezor or BitBox)',
      'Hardware wallet (Ledger, Trezor or BitBox)',
      'Your passkey wallet takes the place of the second hardware wallet.',
    ];
    const word: [Record<string, string>, RegExp][] = [
      [fr['screens/home'] as Record<string, string>, /portefeuilles? matériels?/i],
      [italian['screens/home'] as Record<string, string>, /portafogli[o]? hardware/i],
    ];
    for (const [home, pattern] of word) {
      for (const key of keys) expect(home[key]).toMatch(pattern);
    }
  });
});
