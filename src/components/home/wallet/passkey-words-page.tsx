import { useCallback, useId, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { GlassIcon } from './passkey-glass/page-parts';
import { GlassReveal } from './passkey-glass/reveal';
import { GLASS_EYE_ICON } from './passkey-wallet-icons';

// The recovery words on their page (glass design). What they mean is confirmed point by point in five short lines, each
// with a longer explanation for those who want to read it; the same rules as WARNINGS of the sheet, whose point about
// the paper stands with "I never enter them online".
// `password`: the explanation for a wallet that opens with a password instead of a passkey.
export const WORDS_POINTS: { label: string; detail: string; password?: string }[] = [
  {
    label: 'Who has them has my Bitcoin',
    detail: 'With the 12 words, anyone can take everything in this wallet, even without your passkey.',
    password: 'With the 12 words, anyone can take everything in this wallet, even without your password.',
  },
  {
    label: 'I give them to nobody',
    detail: 'Not even to DFX. We never ask for them. Anyone who asks for them wants to steal from you.',
  },
  {
    label: 'I never enter them online',
    detail:
      'Not on a website and not in a message. Write the words on paper, take no photo and do not store them in the cloud.',
  },
  {
    label: 'Nobody is watching right now',
    detail: 'Nobody is watching you, and your screen is neither shared nor recorded.',
  },
  {
    label: 'DFX cannot replace them',
    detail:
      'The passkey and the 12 words are the only two ways into this wallet. If both are gone, your Bitcoin is lost.',
    password:
      'The password and the 12 words are the only two ways into this wallet. If both are gone, your Bitcoin is lost.',
  },
];

function WordsPoint({
  label,
  detail,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  detail: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <li className="passkey-words-point">
      <label>
        <input
          type="checkbox"
          className="h-[22px] w-[22px] shrink-0 accent-dfxBlue-800"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span id={`${id}-title`} className="min-w-0 font-semibold">
          {translate('screens/home', label)}
        </span>
      </label>
      {/* Outside the label: opening the explanation never ticks the box. */}
      <button
        type="button"
        className="passkey-icon-button"
        aria-label={translate('screens/home', 'More about this')}
        aria-describedby={`${id}-title`}
        aria-expanded={open}
        aria-controls={`${id}-more`}
        onClick={() => setOpen(!open)}
      >
        <GlassIcon path="M6 9l6 6 6-6" className="passkey-turn h-5 w-5" />
      </button>
      <GlassReveal id={`${id}-more`} open={open}>
        <p className="text-sm leading-[1.43] text-dfxGray-800">{translate('screens/home', detail)}</p>
      </GlassReveal>
    </li>
  );
}

export function WordsPoints({
  confirmed,
  disabled,
  askPassword,
  onConfirm,
}: {
  confirmed: boolean[];
  disabled: boolean;
  askPassword: boolean;
  onConfirm: (index: number, value: boolean) => void;
}): JSX.Element {
  return (
    <ul data-testid="passkey-recovery-warnings" className="passkey-step-card">
      {WORDS_POINTS.map(({ label, detail, password }, index) => (
        <WordsPoint
          key={label}
          label={label}
          detail={(askPassword && password) || detail}
          checked={confirmed[index]}
          disabled={disabled}
          onChange={(value) => onConfirm(index, value)}
        />
      ))}
    </ul>
  );
}

// The words stay out of the page until they are uncovered; the cover takes their place, so nothing moves.
export function CoveredWords({
  words,
  covered,
  onUncover,
}: {
  words: string[];
  covered: boolean;
  onUncover: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  // Only when the words appear: a later render never takes the focus back from the buttons.
  const focusOnMount = useCallback((node: HTMLOListElement | null) => node?.focus({ preventScroll: true }), []);
  if (covered) {
    return (
      <button type="button" className="passkey-words-cover" onClick={onUncover}>
        <span className="passkey-words-grid" aria-hidden="true">
          {words.map((_, index) => (
            <span key={index} className="passkey-word" />
          ))}
        </span>
        <span className="passkey-words-cover-label">
          <GlassIcon path={GLASS_EYE_ICON} />
          {translate('screens/home', 'Tap to show')}
        </span>
      </button>
    );
  }
  return (
    <ol
      ref={focusOnMount}
      tabIndex={-1}
      data-testid="passkey-recovery-words"
      aria-label={translate('screens/home', 'Your 12 recovery words')}
      className="passkey-words-grid select-none focus-visible:outline-none"
    >
      {words.map((word, index) => (
        <li key={index} className="passkey-word">
          <span>{index + 1}</span> {word}
        </li>
      ))}
    </ol>
  );
}
