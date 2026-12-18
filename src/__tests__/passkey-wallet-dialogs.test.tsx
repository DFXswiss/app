// Like every app test, the ES module @dfx.swiss/wallet is replaced; this stand-in keeps the contract of its self-check
// helpers (distinct ascending 1-based positions, the asked word among other words of the list, exact comparison) and
// is deterministic. The helpers themselves are tested in DFXswiss/packages (recovery-challenge.test.ts).
// A plain function, not jest.fn: the app's Jest setup resets mock implementations before each test.
const mockPickCalls: [string[], number][] = [];
function mockPickRecoveryChallenge(words: string[], count: number): number[] {
  mockPickCalls.push([words, count]);
  return [2, 5, 11]
    .filter((position) => position <= words.length)
    .concat([1, 2, 3])
    .slice(0, count)
    .sort((a, b) => a - b);
}
jest.mock('@dfx.swiss/wallet', () => ({
  // The relying parties of the package: the settings sheet asks the Waystone module whether the page is production,
  // which derives the page's environment from the host with them.
  RP_IDS: jest.requireActual('@dfx.swiss/wallet').RP_IDS,
  RECOVERY_CHALLENGE_SIZE: 3,
  pickRecoveryChallenge: (words: string[], count: number) => mockPickRecoveryChallenge(words, count),
  recoveryWordOptions: (words: string[], position: number) => {
    const answer = words[position - 1];
    const others = Array.from(new Set(words))
      .filter((word) => word !== answer)
      .slice(0, 3);
    others.splice(position % (others.length + 1), 0, answer);
    return others;
  },
  checkRecoveryWord: (words: string[], position: number, answer: string) => words[position - 1] === answer,
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyRevokeSheet from '../components/home/wallet/passkey-revoke-sheet';
import PasskeySettingsSheet from '../components/home/wallet/passkey-settings-sheet';
import PasskeyWordsSheet from '../components/home/wallet/passkey-words-sheet';
import { FeatureFlags } from '../config/feature-flags';

const mockChangeLanguage = jest.fn();
// In the order the settings context offers them (settings-context-coverage.test.tsx).
const mockLanguages = [
  { id: 2, symbol: 'EN', name: 'English' },
  { id: 1, symbol: 'DE', name: 'German', foreignName: 'Deutsch' },
  { id: 3, symbol: 'FR', name: 'French', foreignName: 'Français' },
  { id: 4, symbol: 'IT', name: 'Italian', foreignName: 'Italiano' },
];
let mockLanguage: (typeof mockLanguages)[number] | undefined = mockLanguages[1];

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
    availableLanguages: mockLanguages,
    language: mockLanguage,
    changeLanguage: mockChangeLanguage,
  }),
}));

const mockNavigate = jest.fn();
jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

describe('Passkey wallet dialogs', () => {
  // The settings groups are open (switch walletSettingsGroups off); passkey-settings-sheet.test.tsx tests the groups
  // that open in place.
  const shippedGroups = FeatureFlags.walletSettingsGroups;
  beforeEach(() => {
    FeatureFlags.walletSettingsGroups = false;
  });
  afterAll(() => {
    FeatureFlags.walletSettingsGroups = shippedGroups;
  });

  describe('hardware wallets entry (switch hardwareWallets)', () => {
    const shipped = FeatureFlags.hardwareWallets;
    const props = {
      busy: false,
      currency: 'CHF' as const,
      onCurrencyChange: jest.fn(),
      onWords: jest.fn(),
      onRefresh: jest.fn(),
      onStatus: jest.fn(),
      onDiagnostics: jest.fn(),
      onAnotherPasskey: jest.fn(),
      onRevoke: jest.fn(),
      onClose: jest.fn(),
    };

    afterEach(() => {
      FeatureFlags.hardwareWallets = shipped;
      mockNavigate.mockReset();
    });

    it('opens the hardware wallets from the settings while the switch is on', () => {
      FeatureFlags.hardwareWallets = true;
      const view = render(<PasskeySettingsSheet {...props} />);

      const entry = screen.getByRole('button', { name: /Hardware wallets/ });
      expect(entry).toHaveTextContent('Ledger, Trezor and BitBox02');
      fireEvent.click(entry);
      expect(mockNavigate).toHaveBeenCalledWith('/wallet/hardware');

      view.rerender(<PasskeySettingsSheet {...props} busy />);
      expect(screen.getByRole('button', { name: /Hardware wallets/ })).toBeDisabled();
    });

    it('shows no entry while the switch is off', () => {
      FeatureFlags.hardwareWallets = false;
      render(<PasskeySettingsSheet {...props} />);

      expect(screen.queryByRole('button', { name: /Hardware wallets/ })).not.toBeInTheDocument();
      expect(screen.queryByText('Ledger, Trezor and BitBox02')).not.toBeInTheDocument();
    });
  });

  it('scrolls a new or changed revocation note into view', () => {
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    const scrolledElements: Element[] = [];
    const scrollIntoView = jest.fn(function trackScrollTarget(this: Element) {
      scrolledElements.push(this);
    });
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    const props = {
      acknowledged: false,
      busy: false,
      last: false,
      onAcknowledged: jest.fn(),
      onRevoke: jest.fn(),
      onClose: jest.fn(),
    };
    try {
      const view = render(<PasskeyRevokeSheet {...props} />);
      expect(scrollIntoView).not.toHaveBeenCalled();
      view.rerender(<PasskeyRevokeSheet {...props} note="first" />);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'nearest' });
      const alertContainer = screen.getByRole('alert').parentElement;
      expect(scrolledElements[0]).toBe(alertContainer);
      expect(alertContainer).toHaveClass('scroll-mt-[84px]');
      view.rerender(<PasskeyRevokeSheet {...props} note="first" />);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      view.rerender(<PasskeyRevokeSheet {...props} note="second" />);
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
      view.rerender(<PasskeyRevokeSheet {...props} />);
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
    } finally {
      if (original) Object.defineProperty(Element.prototype, 'scrollIntoView', original);
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });

  it('warns about imported wallets only this passkey opens, and stays quiet without them', () => {
    const props = {
      acknowledged: false,
      busy: false,
      onAcknowledged: jest.fn(),
      onRevoke: jest.fn(),
      onClose: jest.fn(),
    };
    const view = render(<PasskeyRevokeSheet {...props} importNames={[]} />);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    view.rerender(<PasskeyRevokeSheet {...props} importNames={['Old wallet']} />);
    expect(screen.getByRole('note')).toHaveTextContent('After this, DFX can no longer open these imported wallets');
  });

  it('waits for the check of imported wallets before blocking, and warns in general terms when it failed', () => {
    const props = {
      acknowledged: true,
      busy: false,
      onAcknowledged: jest.fn(),
      onRevoke: jest.fn(),
      onClose: jest.fn(),
    };
    const view = render(<PasskeyRevokeSheet {...props} importNames="checking" />);
    expect(screen.getByRole('status')).toHaveTextContent('Checking imported wallets…');
    expect(screen.getByRole('button', { name: 'Block' })).toBeDisabled();
    view.rerender(<PasskeyRevokeSheet {...props} importNames="unknown" />);
    expect(screen.getByRole('note')).toHaveTextContent('DFX could not check your imported wallets.');
    expect(screen.getByRole('button', { name: 'Block' })).toBeEnabled();
  });

  describe('recovery phrase sheet', () => {
    const warningLabels = [
      'I understand: whoever has these words controls my funds.',
      'I will never give the words to anyone, not even to DFX.',
      'I will never enter the words on a website or in a message.',
      'I will write the words down on paper and keep them in a safe place.',
      'Nobody is watching and my screen is not being shared or recorded.',
      'I understand: if I lose both my passkey and these words, my funds are lost.',
    ];
    const reminder =
      'Write the words down on paper in this order and check each one. Do not copy them, take a screenshot or store them on a device. Keep the paper safe and never show it to anyone. DFX will never ask for these words.';

    function sheetProps() {
      return { busy: false, onReveal: jest.fn(), onDone: jest.fn(), onClose: jest.fn() };
    }

    function revealButton(): HTMLElement {
      return screen.getByRole('button', { name: 'Show recovery phrase' });
    }

    it('lists the warnings in a fixed order and drops the wrong Safe key sentence', () => {
      render(<PasskeyWordsSheet {...sheetProps()} />);
      expect(screen.getByRole('heading', { name: 'Export recovery phrase' })).toBeInTheDocument();
      expect(screen.getByRole('group', { name: 'Before you continue' })).toBeInTheDocument();
      const labels = screen.getAllByRole('checkbox').map((box) => (box.closest('label') as HTMLElement).textContent);
      expect(labels).toHaveLength(warningLabels.length);
      labels.forEach((label, index) => expect(label).toContain(warningLabels[index]));
      expect(labels[1]).toContain('DFX never asks for your words');
      expect(labels[5]).toContain('DFX cannot restore either of them.');
      expect(screen.queryByText(/Safe key/)).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument();
      expect(revealButton()).toHaveAttribute('aria-describedby', 'passkey-words-reveal-hint');
      expect(document.getElementById('passkey-words-reveal-hint')).toHaveTextContent(
        'Next, you confirm with your passkey. The words then appear on this screen.',
      );
    });

    it('keeps the reveal blocked until every warning is confirmed', () => {
      const props = sheetProps();
      render(<PasskeyWordsSheet {...props} />);
      const boxes = screen.getAllByRole('checkbox');
      boxes.forEach((box) => {
        expect(revealButton()).toBeDisabled();
        fireEvent.click(box);
        expect(box).toBeChecked();
      });
      expect(revealButton()).toBeEnabled();
      fireEvent.click(boxes[2]);
      expect(boxes[2]).not.toBeChecked();
      expect(boxes[1]).toBeChecked();
      expect(revealButton()).toBeDisabled();
      fireEvent.click(revealButton());
      expect(props.onReveal).not.toHaveBeenCalled();
      fireEvent.click(boxes[2]);
      expect(revealButton()).toBeEnabled();
      fireEvent.click(revealButton());
      expect(props.onReveal).toHaveBeenCalledTimes(1);
      boxes.forEach((box) => expect(box).toBeDisabled());
    });

    it('shows the words only after the reveal, focuses them and ends with the reminder', () => {
      const props = sheetProps();
      const view = render(<PasskeyWordsSheet {...props} words={['one', 'two']} />);
      // Words that arrive before the confirmed reveal stay hidden.
      expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
      const dialog = screen.getByRole('dialog');
      dialog.scrollTop = 320;
      screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
      fireEvent.click(revealButton());
      expect(dialog.scrollTop).toBe(0);
      expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('1 one');
      expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('2 two');
      expect(screen.getByRole('heading', { name: 'Your 12 recovery words' })).toHaveFocus();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      const note = screen.getByRole('note');
      expect(note).toHaveTextContent('Before you close this window');
      expect(note).toHaveTextContent(reminder);
      expect(
        screen.getByTestId('passkey-recovery-words').compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(props.onDone).toHaveBeenCalledTimes(1);

      // The desk drops the words: the confirmed warnings come back for a retry, still locked.
      view.rerender(<PasskeyWordsSheet {...props} words={undefined} note="export failed" />);
      expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('export failed');
      screen.getAllByRole('checkbox').forEach((box) => {
        expect(box).toBeChecked();
        expect(box).toBeDisabled();
      });
      fireEvent.click(revealButton());
      expect(props.onReveal).toHaveBeenCalledTimes(2);
    });

    it('focuses the recovery heading without a dialog role to provide a scroll container', () => {
      render(<PasskeyWordsSheet {...sheetProps()} words={['one']} />);
      const dialog = screen.getByRole('dialog');
      dialog.removeAttribute('role');

      screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
      fireEvent.click(revealButton());

      expect(screen.getByRole('heading', { name: 'Your 12 recovery words' })).toHaveFocus();
      expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('1 one');
    });

    it('locks every control while busy and closes through Cancel and the close button', () => {
      const props = sheetProps();
      const view = render(<PasskeyWordsSheet {...props} busy />);
      screen.getAllByRole('checkbox').forEach((box) => expect(box).toBeDisabled());
      expect(revealButton()).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(props.onClose).not.toHaveBeenCalled();
      view.rerender(<PasskeyWordsSheet {...props} />);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(props.onClose).toHaveBeenCalledTimes(2);
    });

    const twelve = [
      'abandon',
      'ability',
      'able',
      'about',
      'above',
      'absent',
      'absorb',
      'abstract',
      'absurd',
      'abuse',
      'access',
      'accident',
    ];

    function revealWords(props: ReturnType<typeof sheetProps>, words: string[] = twelve) {
      const view = render(<PasskeyWordsSheet {...props} words={words} />);
      screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
      fireEvent.click(revealButton());
      return view;
    }

    // fireEvent.click does not move focus; a browser focuses the clicked button first.
    function clickFocused(element: HTMLElement): void {
      element.focus();
      expect(element).toHaveFocus();
      fireEvent.click(element);
    }

    function askedPosition(): number {
      const legend = within(screen.getByTestId('passkey-recovery-check')).getByText(/^Word no\. \d+\?$/);
      return Number((legend.textContent as string).replace(/\D/g, ''));
    }

    function options(): HTMLElement[] {
      return within(screen.getByTestId('passkey-recovery-check')).getAllByRole('button');
    }

    it('offers the self-check next to Done and closes without it', () => {
      const props = sheetProps();
      revealWords(props);
      const offer = screen.getByText('Would you like to check that you wrote them down correctly?');
      const start = screen.getByRole('button', { name: 'Check my words' });
      expect(start).toHaveAttribute('aria-describedby', offer.id);
      expect(screen.getByTestId('passkey-recovery-words')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(props.onDone).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('passkey-recovery-check')).not.toBeInTheDocument();
    });

    it('asks three positions by choice, hides the words, and says when an answer is wrong or right', () => {
      const props = sheetProps();
      revealWords(props);
      // A real click focuses the button first; the button is gone afterwards, so the new heading must take focus.
      clickFocused(screen.getByRole('button', { name: 'Check my words' }));
      expect(mockPickCalls[mockPickCalls.length - 1]).toEqual([twelve, 3]);
      expect(screen.getByRole('heading', { name: 'Check your words' })).toHaveFocus();
      expect(
        screen.getByText(
          'Look at your paper, not at a screen, and choose the word at each position. You can stop at any time.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('');

      const asked: number[] = [];
      for (let step = 0; step < 3; step++) {
        const position = askedPosition();
        asked.push(position);
        const right = twelve[position - 1];
        const choices = options().map((option) => option.textContent as string);
        expect(choices).toHaveLength(4);
        expect(new Set(choices).size).toBe(4);
        expect(choices).toContain(right);
        choices.forEach((choice) => expect(twelve).toContain(choice));

        const wrong = options().find((option) => option.textContent !== right) as HTMLElement;
        fireEvent.click(wrong);
        expect(screen.getByRole('status')).toHaveTextContent('That is not right. Look at your paper again.');
        expect(askedPosition()).toBe(position);
        // A second wrong answer puts a new node into the live region, so it is announced again.
        const first = screen.getByText('That is not right. Look at your paper again.');
        fireEvent.click(wrong);
        expect(screen.getByText('That is not right. Look at your paper again.')).not.toBe(first);

        fireEvent.click(options().find((option) => option.textContent === right) as HTMLElement);
        if (step < 2) {
          expect(screen.getByRole('status')).toHaveTextContent('Correct.');
          expect(screen.getByText(/^Word no\. \d+\?$/)).toHaveFocus();
        }
      }
      expect(new Set(asked).size).toBe(3);
      expect([...asked].sort((a, b) => a - b)).toEqual(asked);
      expect(screen.queryByTestId('passkey-recovery-check')).not.toBeInTheDocument();
      // Wrong choices were made on the way, so the end does not claim that every word was right.
      expect(screen.getByTestId('passkey-recovery-check-passed')).toHaveTextContent(
        'You found every word, but not all at the first try. Correct those words on your paper.',
      );
      expect(screen.queryByText('All words you checked are correct.')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-recovery-check-passed')).toHaveFocus();
      expect(screen.getByRole('status')).toHaveTextContent('');
      expect(props.onDone).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(props.onDone).toHaveBeenCalledTimes(1);
    });

    it('says all checked words are correct only when every first choice was right', () => {
      revealWords(sheetProps());
      fireEvent.click(screen.getByRole('button', { name: 'Check my words' }));
      for (let step = 0; step < 3; step++) {
        const right = twelve[askedPosition() - 1];
        fireEvent.click(options().find((option) => option.textContent === right) as HTMLElement);
      }
      expect(screen.getByTestId('passkey-recovery-check-passed')).toHaveTextContent(
        'All words you checked are correct.',
      );
    });

    it('stops the check at any point: back to the words, or Done', () => {
      const props = sheetProps();
      revealWords(props);
      clickFocused(screen.getByRole('button', { name: 'Check my words' }));
      expect(screen.getByRole('heading', { name: 'Check your words' })).toHaveFocus();
      clickFocused(screen.getByRole('button', { name: 'Show the words again' }));
      expect(screen.queryByTestId('passkey-recovery-check')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('1 abandon');
      expect(screen.getByRole('heading', { name: 'Your 12 recovery words' })).toHaveFocus();

      fireEvent.click(screen.getByRole('button', { name: 'Check my words' }));
      expect(screen.getByTestId('passkey-recovery-check')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(props.onDone).toHaveBeenCalledTimes(1);
    });

    it('asks every word of a list shorter than three and locks the check while busy', () => {
      const props = sheetProps();
      const view = revealWords(props, ['wolf', 'moon']);
      fireEvent.click(screen.getByRole('button', { name: 'Check my words' }));
      expect(mockPickCalls[mockPickCalls.length - 1]).toEqual([['wolf', 'moon'], 2]);
      expect(askedPosition()).toBe(1);
      expect(
        options()
          .map((option) => option.textContent)
          .sort(),
      ).toEqual(['moon', 'wolf']);

      view.rerender(<PasskeyWordsSheet {...props} words={['wolf', 'moon']} busy />);
      options().forEach((option) => expect(option).toBeDisabled());
      expect(screen.getByRole('button', { name: 'Show the words again' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();

      view.rerender(<PasskeyWordsSheet {...props} words={['wolf', 'moon']} />);
      fireEvent.click(screen.getByRole('button', { name: 'wolf' }));
      expect(askedPosition()).toBe(2);
      fireEvent.click(screen.getByRole('button', { name: 'moon' }));
      expect(screen.getByTestId('passkey-recovery-check-passed')).toBeInTheDocument();
    });

    it('disables the offer while busy and drops a running check when the words are requested again', () => {
      const props = sheetProps();
      const view = revealWords(props);
      view.rerender(<PasskeyWordsSheet {...props} words={twelve} busy />);
      expect(screen.getByRole('button', { name: 'Check my words' })).toBeDisabled();
      view.rerender(<PasskeyWordsSheet {...props} words={twelve} />);
      fireEvent.click(screen.getByRole('button', { name: 'Check my words' }));
      expect(screen.getByTestId('passkey-recovery-check')).toBeInTheDocument();

      // The desk drops the words; a new reveal shows the words again, not the old check.
      view.rerender(<PasskeyWordsSheet {...props} words={undefined} note="export failed" />);
      expect(screen.queryByTestId('passkey-recovery-check')).not.toBeInTheDocument();
      fireEvent.click(revealButton());
      view.rerender(<PasskeyWordsSheet {...props} words={twelve} />);
      expect(screen.getByTestId('passkey-recovery-words')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-recovery-check')).not.toBeInTheDocument();
    });

    it('asks the password of a password wallet before the words and does not keep it', () => {
      const props = sheetProps();
      const view = render(<PasskeyWordsSheet {...props} askPassword accountId="acc-3" words={['one']} />);
      expect(document.getElementById('passkey-words-reveal-hint')).toHaveTextContent(
        'Next, enter the password of this wallet. The words then appear on this screen.',
      );
      const field = screen.getByLabelText('Password');
      expect(field).toHaveAttribute('type', 'password');
      expect(field).toHaveAttribute('autocomplete', 'current-password');
      // The password manager saves the password under this wallet, never under another login of this origin.
      const username = screen.getByTestId('passkey-password-username') as HTMLInputElement;
      expect(username).toHaveAttribute('autocomplete', 'username');
      expect(username).toHaveValue('DFX Wallet acc-3');
      expect(username.readOnly).toBe(true);
      expect(username.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
      // Every warning confirmed, but no password yet.
      expect(revealButton()).toBeDisabled();
      fireEvent.change(field, { target: { value: 'correct horse battery' } });
      fireEvent.click(revealButton());
      expect(props.onReveal).toHaveBeenCalledWith('correct horse battery');
      expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('1 one');
      // A message while the words show stays at the top of the sheet, as for a PRF wallet.
      view.rerender(<PasskeyWordsSheet {...props} askPassword words={['one']} note="Copied" />);
      expect(screen.getByRole('alert')).toHaveTextContent('Copied');
      expect(screen.getByRole('alert').compareDocumentPosition(screen.getByTestId('passkey-recovery-words'))).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );

      // A wrong password: the desk drops the words and names it; the field is empty for the next try.
      view.rerender(
        <PasskeyWordsSheet {...props} askPassword words={undefined} note="This password is not correct." />,
      );
      expect(screen.getByRole('alert')).toHaveTextContent('This password is not correct.');
      // Next to the field, not at the top of the sheet.
      expect(screen.getByLabelText('Password').parentElement).toContainElement(screen.getByRole('alert'));
      expect(screen.getByLabelText('Password')).toHaveValue('');
      expect(revealButton()).toBeDisabled();
      view.rerender(<PasskeyWordsSheet {...props} askPassword busy words={undefined} />);
      expect(screen.getByLabelText('Password')).toBeDisabled();
    });

    it('starts again with no confirmation after the sheet was closed', () => {
      const props = sheetProps();
      const first = render(<PasskeyWordsSheet {...props} />);
      screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
      fireEvent.click(revealButton());
      first.unmount();
      render(<PasskeyWordsSheet {...props} words={['one']} />);
      screen.getAllByRole('checkbox').forEach((box) => {
        expect(box).not.toBeChecked();
        expect(box).toBeEnabled();
      });
      expect(revealButton()).toBeDisabled();
      expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
    });
  });

  it('confirms the revocation without a reason choice', () => {
    const onAcknowledged = jest.fn();
    const onRevoke = jest.fn(),
      onClose = jest.fn();
    const props = {
      acknowledged: false,
      busy: false,
      last: false,
      onAcknowledged,
      onRevoke,
      onClose,
    };
    const view = render(<PasskeyRevokeSheet {...props} />);
    expect(screen.getByText('You confirm one last time with this passkey.')).toBeInTheDocument();
    // Another active passkey remains: no warning about the last one and no way to the words here.
    expect(screen.queryByTestId('passkey-revoke-last')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show recovery words now' })).not.toBeInTheDocument();
    // wallet-api revokes without a reason, so the sheet no longer asks for one.
    expect(screen.queryByText('What happened?')).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Block', exact: true })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    expect(onAcknowledged).toHaveBeenCalledWith(true);
    view.rerender(<PasskeyRevokeSheet {...props} acknowledged />);
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    expect(onRevoke).toHaveBeenCalledTimes(1);
    view.rerender(<PasskeyRevokeSheet {...props} acknowledged busy note="failure" />);
    expect(screen.getByRole('alert')).toHaveTextContent('failure');
    expect(screen.getByRole('button', { name: 'Block', exact: true })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).not.toHaveBeenCalled();
    view.rerender(<PasskeyRevokeSheet {...props} acknowledged />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('warns before the last passkey is blocked, offers the words and still lets the user block', () => {
    const onAcknowledged = jest.fn(),
      onRevoke = jest.fn(),
      onWords = jest.fn();
    const props = {
      acknowledged: false,
      busy: false,
      last: true,
      onAcknowledged,
      onRevoke,
      onClose: jest.fn(),
      onWords,
    };
    const view = render(<PasskeyRevokeSheet {...props} />);
    const warning = screen.getByTestId('passkey-revoke-last');
    expect(warning).toHaveTextContent(
      'This is your only passkey. After this, nothing opens this wallet in the DFX app. You can then reach your Bitcoin only with your 12 recovery words in another app.',
    );
    const words = within(warning).getByRole('button', { name: 'Show recovery words now' });
    fireEvent.click(words);
    expect(onWords).toHaveBeenCalledTimes(1);

    // The words are an offer, not a step: the explicit confirmation alone enables Block.
    expect(screen.getByRole('button', { name: 'Block', exact: true })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    expect(onAcknowledged).toHaveBeenCalledWith(true);
    view.rerender(<PasskeyRevokeSheet {...props} acknowledged />);
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    expect(onRevoke).toHaveBeenCalledTimes(1);

    view.rerender(<PasskeyRevokeSheet {...props} acknowledged busy />);
    expect(screen.getByRole('button', { name: 'Show recovery words now' })).toBeDisabled();

    // A session that cannot show the words keeps the warning without the button.
    view.rerender(<PasskeyRevokeSheet {...props} onWords={undefined} />);
    expect(screen.getByTestId('passkey-revoke-last')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show recovery words now' })).not.toBeInTheDocument();
  });

  it('exposes the remaining settings actions', () => {
    const onWords = jest.fn(),
      onExit = jest.fn(),
      onRefresh = jest.fn();
    const onStatus = jest.fn(),
      onDiagnostics = jest.fn(),
      onAnotherPasskey = jest.fn(),
      onRevoke = jest.fn();
    const onClose = jest.fn();
    const props = {
      busy: false,
      currency: 'CHF' as const,
      onCurrencyChange: jest.fn(),
      onWords,
      onExit,
      onRefresh,
      onStatus,
      onDiagnostics,
      onAnotherPasskey,
      onRevoke,
      onClose,
    };
    const view = render(<PasskeySettingsSheet {...props} />);
    expect(screen.getByText('Unlocked')).toBeInTheDocument();
    expect(screen.queryByText('In case the passkey is gone')).not.toBeInTheDocument();
    expect(screen.queryByText('Storage')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Only on this device. If it is lost, you need your recovery words.'),
    ).not.toBeInTheDocument();
    // Address verification against a server list is gone; wallet-api checks the payment instead.
    expect(screen.queryByRole('button', { name: /Check addresses/ })).not.toBeInTheDocument();
    // The recovery phrase and the way out of DFX (M-04, E-05) sit under Export, closed at first (owner order of
    // 2026-12-15); there is no group Advanced any more.
    expect(screen.queryByRole('button', { name: /Export recovery phrase/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open your wallet outside DFX/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Advanced' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(screen.getByRole('button', { name: /Export recovery phrase/ })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    const exitButton = screen.getByRole('button', { name: /Open your wallet outside DFX/ });
    expect(exitButton).toHaveTextContent('Standard wallets and watch-only');
    expect(exitButton.parentElement).toBe(screen.getByRole('button', { name: /Export recovery phrase/ }).parentElement);
    fireEvent.click(exitButton);
    fireEvent.click(screen.getByRole('button', { name: 'Reload data' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check passkey status' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use another passkey' }));
    expect(screen.queryByRole('button', { name: 'Block passkey' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Danger zone' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    [onWords, onExit, onRefresh, onStatus, onDiagnostics, onAnotherPasskey, onRevoke].forEach((fn) =>
      expect(fn).toHaveBeenCalledTimes(1),
    );
    // The sheet's only Close is the X at the top left (CONTRIBUTING.md, "Navigation: the way back").
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    view.rerender(<PasskeySettingsSheet {...props} note="failure" />);
    expect(screen.getByText('Unlocked')).toBeInTheDocument();
    expect(screen.queryByText('Unlock to view')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('failure');
    // The status check lists the account's passkeys with the session token alone; no credential id needed.
    expect(screen.getByRole('button', { name: 'Check passkey status' })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Export recovery phrase/ })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    expect(onWords).toHaveBeenCalledTimes(2);

    view.rerender(<PasskeySettingsSheet {...props} noteKind="refresh" note="Konten: 1" />);
    expect(screen.getByRole('button', { name: 'Reload data' })).toHaveTextContent('Konten: 1');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    view.rerender(<PasskeySettingsSheet {...props} noteKind="status" note="credential: Aktiv" />);
    expect(screen.getByRole('button', { name: 'Check passkey status' })).toHaveTextContent('credential: Aktiv');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    view.rerender(<PasskeySettingsSheet {...props} noteKind="diagnostics" note="ignored" />);
    expect(screen.getByRole('button', { name: 'Record a diagnostic' })).toHaveTextContent('Diagnostic recorded.');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Only a password wallet (a passkey without PRF) offers the password change.
    expect(screen.queryByRole('button', { name: 'Change password' })).not.toBeInTheDocument();
    const onPassword = jest.fn();
    view.rerender(<PasskeySettingsSheet {...props} onPassword={onPassword} />);
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(onPassword).toHaveBeenCalledTimes(1);
    view.rerender(<PasskeySettingsSheet {...props} onPassword={onPassword} busy />);
    expect(screen.getByRole('button', { name: 'Change password' })).toBeDisabled();

    // With the switch walletExit off the desk passes no onExit: the row is not there at all; Export keeps the phrase.
    view.rerender(<PasskeySettingsSheet {...props} onExit={undefined} />);
    expect(screen.queryByRole('button', { name: /Open your wallet outside DFX/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export recovery phrase/ })).toBeEnabled();

    view.rerender(<PasskeySettingsSheet {...props} busy />);
    expect(screen.getByRole('button', { name: /Export recovery phrase/ })).toBeDisabled();
    // Export and the danger zone, opened above, stay open while the same sheet is shown.
    expect(screen.getByRole('button', { name: 'Export' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /Open your wallet outside DFX/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Block passkey' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reload data' })).toBeDisabled();
    screen.getAllByRole('button', { name: 'Close' }).forEach((button) => expect(button).toBeDisabled());
  });

  // The error sits at the top of the sheet while the button of a failed action may be far below it (Reload data on
  // a phone): a new error sentence is scrolled into view, a result sentence of a row is not.
  it('scrolls a new error sentence into view, and nothing else', () => {
    const scrolled: Element[] = [];
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    const scrollIntoView = jest.fn(function (this: Element) {
      scrolled.push(this);
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    try {
      const props = {
        busy: false,
        currency: 'CHF' as const,
        onCurrencyChange: jest.fn(),
        onWords: jest.fn(),
        onRefresh: jest.fn(),
        onStatus: jest.fn(),
        onDiagnostics: jest.fn(),
        onAnotherPasskey: jest.fn(),
        onRevoke: jest.fn(),
        onClose: jest.fn(),
      };
      const view = render(<PasskeySettingsSheet {...props} />);
      expect(scrollIntoView).not.toHaveBeenCalled();

      view.rerender(<PasskeySettingsSheet {...props} note="Your wallet was refreshed too often." />);
      const alert = screen.getByRole('alert');
      expect(alert).toHaveClass('scroll-mt-[84px]');
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scrolled).toEqual([alert]);

      // The same sentence again (another render, busy for a moment) does not scroll the sheet again.
      view.rerender(<PasskeySettingsSheet {...props} busy note="Your wallet was refreshed too often." />);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);

      // A repeated failure of the same action: the desk clears the note before it runs again, so the same sentence
      // comes back as a new alert and is scrolled into view again.
      view.rerender(<PasskeySettingsSheet {...props} />);
      view.rerender(<PasskeySettingsSheet {...props} note="Your wallet was refreshed too often." />);
      expect(scrollIntoView).toHaveBeenCalledTimes(2);

      // Another error replaces it: that one is scrolled into view as well.
      view.rerender(<PasskeySettingsSheet {...props} note="failure" />);
      expect(scrollIntoView).toHaveBeenCalledTimes(3);
      expect(scrolled[2]).toBe(screen.getByRole('alert'));

      // The result sentences of Reload data, the status check and the diagnostic stay at their row.
      view.rerender(<PasskeySettingsSheet {...props} noteKind="refresh" note="Konten: 1" />);
      view.rerender(<PasskeySettingsSheet {...props} noteKind="status" note="credential: Aktiv" />);
      view.rerender(<PasskeySettingsSheet {...props} noteKind="diagnostics" note="ignored" />);
      expect(scrollIntoView).toHaveBeenCalledTimes(3);
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', original);
      else delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('shows the wallets entry only with its handler and opens the wallet list', () => {
    const onWallets = jest.fn();
    const props = {
      busy: false,
      currency: 'CHF' as const,
      onCurrencyChange: jest.fn(),
      onWords: jest.fn(),
      onRefresh: jest.fn(),
      onStatus: jest.fn(),
      onDiagnostics: jest.fn(),
      onAnotherPasskey: jest.fn(),
      onRevoke: jest.fn(),
      onClose: jest.fn(),
    };
    const view = render(<PasskeySettingsSheet {...props} />);
    expect(screen.queryByRole('heading', { name: 'Wallets' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Manage wallets/ })).not.toBeInTheDocument();

    view.rerender(<PasskeySettingsSheet {...props} onWallets={onWallets} />);
    expect(screen.getByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
    const entry = screen.getByRole('button', { name: /Manage wallets/ });
    expect(entry).toHaveTextContent('Add addresses, extended public keys and private keys');
    fireEvent.click(entry);
    expect(onWallets).toHaveBeenCalledTimes(1);

    view.rerender(<PasskeySettingsSheet {...props} onWallets={onWallets} busy />);
    expect(screen.getByRole('button', { name: /Manage wallets/ })).toBeDisabled();
  });

  it('offers DFX Ultra in the settings only with its handler', () => {
    const onUltra = jest.fn();
    const props = {
      busy: false,
      currency: 'CHF' as const,
      onCurrencyChange: jest.fn(),
      onWords: jest.fn(),
      onRefresh: jest.fn(),
      onStatus: jest.fn(),
      onDiagnostics: jest.fn(),
      onAnotherPasskey: jest.fn(),
      onRevoke: jest.fn(),
      onClose: jest.fn(),
    };
    const view = render(<PasskeySettingsSheet {...props} />);
    expect(screen.queryByRole('button', { name: 'DFX Ultra' })).not.toBeInTheDocument();

    view.rerender(<PasskeySettingsSheet {...props} onUltra={onUltra} />);
    const ultra = screen.getByRole('button', { name: 'DFX Ultra' });
    expect(ultra).toHaveTextContent('High-security wallet with 2 of 3 keys');
    fireEvent.click(ultra);
    expect(onUltra).toHaveBeenCalledTimes(1);

    view.rerender(<PasskeySettingsSheet {...props} onUltra={onUltra} busy />);
    expect(screen.getByRole('button', { name: 'DFX Ultra' })).toBeDisabled();
  });

  it('chooses the wallet currency and the app language in the settings', () => {
    const onCurrencyChange = jest.fn();
    const props = {
      busy: false,
      currency: 'EUR' as const,
      onCurrencyChange,
      onWords: jest.fn(),
      onExit: jest.fn(),
      onRefresh: jest.fn(),
      onStatus: jest.fn(),
      onDiagnostics: jest.fn(),
      onAnotherPasskey: jest.fn(),
      onRevoke: jest.fn(),
      onClose: jest.fn(),
    };
    mockLanguage = mockLanguages[1];
    const view = render(<PasskeySettingsSheet {...props} />);
    expect(screen.getByRole('heading', { name: 'Display' })).toBeInTheDocument();

    const currencies = screen.getByRole('group', { name: 'Currency' });
    expect(
      within(currencies)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['CHF', 'EUR', 'USD']);
    expect(within(currencies).getByRole('button', { name: 'EUR' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(currencies).getByRole('button', { name: 'CHF' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(within(currencies).getByRole('button', { name: 'USD' }));
    expect(onCurrencyChange).toHaveBeenCalledWith('USD');

    const languages = screen.getByRole('group', { name: 'Language' });
    expect(
      within(languages)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['English', 'Deutsch', 'Français', 'Italiano']);
    expect(within(languages).getByRole('button', { name: 'Deutsch' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(languages).getByRole('button', { name: 'Français' })).toHaveAttribute('lang', 'fr');
    fireEvent.click(within(languages).getByRole('button', { name: 'Italiano' }));
    expect(mockChangeLanguage).toHaveBeenCalledWith(mockLanguages[3]);

    // Before the app language is known, no language is marked as chosen.
    mockLanguage = undefined;
    view.rerender(<PasskeySettingsSheet {...props} />);
    within(screen.getByRole('group', { name: 'Language' }))
      .getAllByRole('button')
      .forEach((button) => expect(button).toHaveAttribute('aria-pressed', 'false'));
    mockLanguage = mockLanguages[1];
  });
});
