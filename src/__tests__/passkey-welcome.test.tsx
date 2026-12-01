jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { PASSKEY_CARD_BACKGROUND } from '../components/home/wallet/passkey-wallet-card';
import PasskeyWelcome from '../components/home/wallet/passkey-welcome';

const onCreate = jest.fn();
const onBack = jest.fn();

function Harness({ initial, rejected }: { initial: string; rejected?: string }): JSX.Element {
  const [name, setName] = useState(initial);
  const [nameError, setNameError] = useState(rejected);
  return (
    <PasskeyWelcome
      name={name}
      nameError={nameError}
      onNameChange={(next) => {
        setName(next);
        setNameError(undefined);
      }}
      onCreate={onCreate}
      onBack={onBack}
    />
  );
}

function field(): HTMLInputElement {
  return screen.getByLabelText('Wallet name') as HTMLInputElement;
}

describe('PasskeyWelcome', () => {
  beforeEach(() => jest.clearAllMocks());

  it('explains the passkey, focuses the heading and shows the prefilled name on the card', () => {
    render(<Harness initial="DFX Wallet 2026-11-28 09:05" />);
    const heading = screen.getByRole('heading', { name: 'Welcome to your DFX wallet' });
    expect(heading).toHaveFocus();
    expect(screen.getByText('We are now creating your new DFX wallet, secured with a passkey.')).toBeInTheDocument();
    expect(screen.getByText('A passkey is a digital key that replaces passwords.')).toBeInTheDocument();
    expect(
      screen.getByText('You log in to your wallet only with this passkey. DFX never sees your keys.'),
    ).toBeInTheDocument();
    expect(field().value).toBe('DFX Wallet 2026-11-28 09:05');
    expect(field()).toHaveAttribute('aria-invalid', 'false');
    expect(field()).toHaveAttribute('aria-describedby', 'passkey-wallet-name-hint');
    expect(screen.getByText('1 to 64 characters.')).toHaveClass('text-dfxGray-800');
    expect(screen.getByText('We are now creating your new DFX wallet, secured with a passkey.')).toHaveClass(
      'text-dfxGray-800',
    );
    expect(screen.getByRole('button', { name: 'Create wallet' })).toHaveClass('bg-dfxBlue-800');
    expect(screen.getByRole('button', { name: 'Create wallet' }).querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Back' })).toHaveClass('border-dfxGray-500', 'bg-white');
    expect(screen.getByRole('button', { name: 'Back' }).querySelector('svg')).toBeNull();
    expect(screen.getByTestId('passkey-flow')).toHaveAttribute('data-variant', 'signup');
    expect(screen.getByTestId('passkey-flow')).toHaveClass('max-w-[560px]');

    const card = screen.getByTestId('passkey-welcome-card');
    expect(card).toHaveAttribute('aria-hidden', 'true');
    expect(card).toHaveTextContent('DFX Wallet 2026-11-28 09:05');
    // jsdom drops a gradient background, so the shared card background is checked as a value.
    expect(PASSKEY_CARD_BACKGROUND.backgroundImage).toContain('https://dfx.swiss/images/app/berge.jpg');
    expect(card.querySelector('#dfxwelcome_p0')).not.toBeNull();
    expect(card.querySelector('#dfxwelcome_clip')).not.toBeNull();
  });

  it('creates the wallet with the trimmed name from the button and from Enter', () => {
    render(<Harness initial="DFX Wallet 2026-11-28 09:05" />);
    fireEvent.change(field(), { target: { value: '  Holiday  ' } });
    expect(screen.getByTestId('passkey-welcome-card')).toHaveTextContent('Holiday');
    fireEvent.click(screen.getByRole('button', { name: 'Create wallet' }));
    expect(onCreate).toHaveBeenLastCalledWith('Holiday');

    fireEvent.keyDown(field(), { key: 'a' });
    expect(onCreate).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onCreate).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows each rule the name breaks, marks the field invalid and keeps the ceremony closed', () => {
    render(<Harness initial="" />);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create wallet' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Please enter a wallet name.');
    expect(field()).toHaveFocus();
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(field()).toHaveAttribute('aria-describedby', 'passkey-wallet-name-hint passkey-wallet-name-error');

    fireEvent.change(field(), { target: { value: 'x'.repeat(65) } });
    expect(screen.getByRole('alert')).toHaveTextContent('The wallet name can have at most 64 characters.');

    fireEvent.change(field(), { target: { value: '🙂'.repeat(17) } });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The wallet name is too long. Use fewer special characters or emoji.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create wallet' }));
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.change(field(), { target: { value: 'My\twallet' } });
    expect(screen.getByRole('alert')).toHaveTextContent('The wallet name cannot contain control characters.');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.change(field(), { target: { value: 'My wallet' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(field()).toHaveAttribute('aria-invalid', 'false');
  });

  it('shows a name the wallet package rejected on the field until the name changes', () => {
    render(
      <Harness
        initial="Rejected name"
        rejected="This wallet name cannot be used. Please choose another name."
      />,
    );
    expect(field()).toHaveFocus();
    expect(screen.getByRole('heading', { name: 'Welcome to your DFX wallet' })).not.toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This wallet name cannot be used. Please choose another name.',
    );
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(field()).toHaveAttribute('aria-describedby', 'passkey-wallet-name-hint passkey-wallet-name-error');

    fireEvent.click(screen.getByRole('button', { name: 'Create wallet' }));
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.change(field(), { target: { value: 'Other name' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(field()).toHaveAttribute('aria-invalid', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Create wallet' }));
    expect(onCreate).toHaveBeenLastCalledWith('Other name');
  });

  it('shows its own rule before a rejection of the wallet package', () => {
    render(<Harness initial="" rejected="This wallet name cannot be used. Please choose another name." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Please enter a wallet name.');
  });

  it('goes back without creating a wallet', () => {
    render(<Harness initial="DFX Wallet 2026-11-28 09:05" />);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onCreate).not.toHaveBeenCalled();
  });
});
