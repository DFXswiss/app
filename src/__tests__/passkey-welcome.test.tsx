let mockLanguage: { symbol: string } | undefined;

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
    language: mockLanguage,
  }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { createRef, useState, type JSX, type RefObject } from 'react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { PASSKEY_CARD_BACKGROUND } from '../components/home/wallet/passkey-wallet-card';
import PasskeyWelcome, { PasskeyCreating } from '../components/home/wallet/passkey-welcome';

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
  beforeEach(() => {
    jest.clearAllMocks();
    mockLanguage = undefined;
  });

  it('explains self-custody as plain text with a help link, and asks for nothing', () => {
    render(<Harness initial="DFX Wallet 2026-11-28 09:05" />);
    const custody = screen.getByTestId('passkey-welcome-custody');
    expect(custody).toHaveTextContent('You alone hold your bitcoin. DFX can neither access it nor restore it.');
    expect(custody).toHaveTextContent('You can find your 12 recovery words at any time under Settings → Export.');
    const link = screen.getByRole('link', { name: 'How to open your wallet with your 12 words, without DFX' });
    expect(link).toHaveAttribute('href', 'https://docs.dfx.swiss/en/wallet-exit.html');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    // Informational only: no checkbox, no extra button, nothing to confirm before Create wallet.
    expect(screen.queryByRole('checkbox')).toBeNull();
    // the way back at the top left, then Create wallet
    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent),
    ).toEqual(['Back', 'Create wallet']);
    fireEvent.click(screen.getByRole('button', { name: 'Create wallet' }));
    expect(onCreate).toHaveBeenCalledWith('DFX Wallet 2026-11-28 09:05');
  });

  // Only on /wallet/new: the visible switch to the login of an existing wallet, after Create wallet; it creates nothing.
  it('offers the login of an existing wallet only when asked to, without creating anything', () => {
    const onExisting = jest.fn();
    render(
      <PasskeyWelcome
        name="DFX Wallet"
        onNameChange={jest.fn()}
        onCreate={onCreate}
        onBack={onBack}
        onExisting={onExisting}
      />,
    );
    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent),
    ).toEqual(['Back', 'Create wallet', 'Log in with existing wallet']);
    fireEvent.click(screen.getByRole('button', { name: 'Log in with existing wallet' }));
    expect(onExisting).toHaveBeenCalledTimes(1);
    expect(onCreate).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
  });

  // Outside a wallet page (/login) the arrow of the app header is the way back: without onBack the step draws none,
  // neither at the top left nor inline.
  it('draws no way back without onBack', () => {
    render(<PasskeyWelcome name="DFX Wallet" onNameChange={jest.fn()} onCreate={onCreate} />);
    expect(screen.queryByTestId('passkey-flow-back')).toBeNull();
    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent),
    ).toEqual(['Create wallet']);
  });

  it('opens the help page in the language of the app', () => {
    mockLanguage = { symbol: 'DE' };
    render(<Harness initial="DFX Wallet" />);
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://docs.dfx.swiss/de/wallet-exit.html');
  });

  it('explains the passkey, focuses the heading and shows the prefilled name on the card', () => {
    render(<Harness initial="DFX Wallet 2026-11-28 09:05" />);
    const heading = screen.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' });
    expect(heading).toHaveFocus();
    expect(
      screen.getByText('We are now creating your new DFX Web Wallet, secured with a passkey.'),
    ).toBeInTheDocument();
    expect(screen.getByText('A passkey is a digital key that replaces passwords.')).toBeInTheDocument();
    expect(
      screen.getByText('You log in to your wallet only with this passkey. DFX never sees your keys.'),
    ).toBeInTheDocument();
    expect(field().value).toBe('DFX Wallet 2026-11-28 09:05');
    expect(field()).toHaveAttribute('aria-invalid', 'false');
    expect(field()).toHaveAttribute('aria-describedby', 'passkey-wallet-name-hint');
    expect(screen.getByText('1 to 64 characters.')).toHaveClass('text-dfxGray-800');
    expect(screen.getByText('We are now creating your new DFX Web Wallet, secured with a passkey.')).toHaveClass(
      'text-dfxGray-800',
    );
    expect(screen.getByRole('button', { name: 'Create wallet' })).toHaveClass('bg-dfxBlue-800');
    expect(screen.getByRole('button', { name: 'Create wallet' }).querySelector('svg')).not.toBeNull();
    // the way back at the top left, before the card (CONTRIBUTING.md, "Navigation: the way back")
    expect(screen.getByTestId('passkey-flow-back')).toContainElement(screen.getByRole('button', { name: 'Back' }));
    expect(
      screen.getByRole('button', { name: 'Back' }).compareDocumentPosition(screen.getByTestId('passkey-welcome-card')),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByTestId('passkey-flow')).toHaveAttribute('data-variant', 'signup');
    expect(screen.getByTestId('passkey-flow')).toHaveClass('max-w-[560px]');

    const card = screen.getByTestId('passkey-welcome-card');
    expect(card).toHaveAttribute('aria-hidden', 'true');
    expect(card).toHaveTextContent('DFX Wallet 2026-11-28 09:05');
    // jsdom drops a gradient background, so the shared card background is checked as a value.
    expect(PASSKEY_CARD_BACKGROUND.backgroundImage).toContain('url(/images/berge.jpg)');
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
    render(<Harness initial="Rejected name" rejected="This wallet name cannot be used. Please choose another name." />);
    expect(field()).toHaveFocus();
    expect(screen.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).not.toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('This wallet name cannot be used. Please choose another name.');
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

// Owner decision of 2026-12-30: the glass design asks for the name only.
describe('PasskeyWelcome in the glass design', () => {
  function Glass({ initial }: { initial: string }): JSX.Element {
    return (
      <GlassDesignContext.Provider value={createRef<Set<string>>() as RefObject<Set<string>>}>
        <Harness initial={initial} />
      </GlassDesignContext.Provider>
    );
  }

  it('greets and asks for the name, without the sentences on the passkey, self-custody and the 12 words', () => {
    render(<Glass initial="DFX Wallet" />);
    expect(screen.getByRole('heading', { name: 'Welcome to DFX' })).toHaveFocus();
    const name = screen.getByLabelText('Give your wallet a name');
    expect(name).toHaveValue('DFX Wallet');
    expect(name).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByTestId('passkey-welcome-custody')).toBeNull();
    expect(screen.queryByText(/passkey/i)).toBeNull();
    expect(screen.queryByText('1 to 64 characters.')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create wallet' }));
    expect(onCreate).toHaveBeenCalledWith('DFX Wallet');
  });

  it('still names the rule a wrong name breaks, tied to the field', () => {
    onCreate.mockClear();
    render(<Glass initial="" />);
    fireEvent.click(screen.getByRole('button', { name: 'Create wallet' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Please enter a wallet name.');
    expect(screen.getByLabelText('Give your wallet a name')).toHaveAttribute(
      'aria-describedby',
      'passkey-wallet-name-error',
    );
    expect(onCreate).not.toHaveBeenCalled();
  });
});

describe('PasskeyCreating', () => {
  it('shows the chosen name, asks the browser to save the passkey and cancels', () => {
    const onCancel = jest.fn();
    render(<PasskeyCreating name="DFX Wallet 2026-11-28 09:05" onCancel={onCancel} />);
    const heading = screen.getByRole('heading', { name: 'Creating your wallet' });
    expect(heading).toHaveFocus();
    expect(heading.tagName).toBe('H2');
    expect(heading).toHaveClass('text-center');
    expect(screen.getByTestId('passkey-flow')).toHaveAttribute('data-variant', 'signup');
    const card = screen.getByTestId('passkey-creating-card');
    expect(card).toHaveTextContent('Wallet');
    expect(card).toHaveTextContent('DFX Wallet 2026-11-28 09:05');
    expect(card.querySelector('#dfxcreating_p0')).not.toBeNull();
    const spinner = screen.getByTestId('passkey-dfx-spinner');
    expect(spinner).toHaveClass('w-40');
    expect(spinner.querySelector('source')).toHaveAttribute('media', '(prefers-reduced-motion: reduce)');
    expect(spinner.querySelector('source')).toHaveAttribute('srcset', '/images/passkey-loader-still.svg');
    const img = spinner.querySelector('img');
    expect(img).toHaveAttribute('src', '/images/passkey-loader.svg');
    expect(img).toHaveClass('h-auto', 'w-40');
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(
      'Your browser now asks you to save the passkey. Confirm it with your fingerprint, face or device PIN.',
    );
    expect(status).toHaveClass('text-center');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveClass('border-dfxGray-500', 'bg-white');
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
