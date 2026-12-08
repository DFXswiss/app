import { useCallback, useState } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeySheet from './passkey-sheet';

interface PasskeyWordsSheetProps {
  words?: string[];
  // Shown under the words once they are revealed, e.g. the first address of the emergency export.
  afterWords?: JSX.Element;
  note?: string;
  busy: boolean;
  returnFocus?: HTMLElement | null;
  // A password wallet (a passkey without PRF): the words open with the password of the wallet, entered here, instead
  // of the passkey. The password goes straight to onReveal and is not kept by the sheet after the click.
  askPassword?: boolean;
  onReveal: (password?: string) => void;
  onDone: () => void;
  onClose: () => void;
}

export const PASSKEY_WORDS_PASSWORD_HINT =
  'Next, enter the password of this wallet. The words then appear on this screen.';

// The recovery words are offered only through this sheet and only on request: "Export recovery phrase" in the
// settings, and the emergency link on the login screen (passkey-emergency-words.tsx), which works without
// wallet-api. Nothing reminds of or requires this backup, on purpose (a business decision, not a defect; see "No forced
// backup in the passkey wallet" in CONTRIBUTING.md).
//
// Every point is confirmed on its own before the words are even requested from the passkey.
// The order runs from what the words are, to who may ask for them, to how they are kept, to the
// surroundings right now, to what happens when both ways in are gone.
const WARNINGS: { label: string; detail: string }[] = [
  {
    label: 'I understand: whoever has these words controls my funds.',
    detail: 'With the 12 words, anyone can take everything in this wallet, even without your passkey.',
  },
  {
    label: 'I will never give the words to anyone, not even to DFX.',
    detail:
      'DFX never asks for your words – not by phone, e-mail, chat or support – and cannot restore them for you. Anyone who asks for them wants to steal from you.',
  },
  {
    label: 'I will never enter the words on a website or in a message.',
    detail:
      'Do not type them into a website, app, chat or e-mail, and do not keep them as a screenshot, photo or in a cloud. Fake pages and stolen backups are the most common way funds are lost.',
  },
  {
    label: 'I will write the words down on paper and keep them in a safe place.',
    detail:
      'Write them down offline and in the right order. Keep the paper where only you can reach it and where it is protected from loss and damage.',
  },
  {
    label: 'Nobody is watching and my screen is not being shared or recorded.',
    detail:
      'Check that no person and no camera can see your screen, and that screen sharing, remote access and screen recording are switched off.',
  },
  {
    label: 'I understand: if I lose both my passkey and these words, my funds are lost.',
    detail: 'The passkey and the 12 words are the only two ways into this wallet. DFX cannot restore either of them.',
  },
];

export default function PasskeyWordsSheet({
  words,
  afterWords,
  note,
  busy,
  returnFocus,
  askPassword = false,
  onReveal,
  onDone,
  onClose,
}: PasskeyWordsSheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  // Lives only as long as this sheet: closing or cancelling unmounts it and every confirmation is gone.
  const [confirmed, setConfirmed] = useState<boolean[]>(() => WARNINGS.map(() => false));
  const [revealed, setRevealed] = useState(false);
  const [password, setPassword] = useState('');
  const allConfirmed = confirmed.every(Boolean);
  const passwordMissing = askPassword && password === '';
  // Words that arrive without a confirmed reveal on this sheet are never shown.
  const shown = revealed ? words : undefined;
  // Return from the checklist's scroll position before focusing the words below the sticky header.
  const focusOnMount = useCallback((node: HTMLHeadingElement | null) => {
    if (!node) return;
    const sheet = node.closest<HTMLElement>('[role="dialog"]');
    if (sheet) sheet.scrollTop = 0;
    node.focus({ preventScroll: true });
  }, []);
  // The note sits above the warnings while the reveal button is at the bottom, so a note that appears after the
  // reveal is scrolled into view (as in the revoke sheet; scroll-mt keeps it clear of the sticky title, which is
  // 84px: p-5 around the h-11 close button of passkey-sheet.tsx).
  const scrollIntoViewOnMount = useCallback(
    (node: HTMLParagraphElement | null) => node?.scrollIntoView?.({ block: 'nearest' }),
    [],
  );
  const button =
    'min-h-[52px] rounded-[12px] px-4 text-base font-normal focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';

  function confirm(index: number, value: boolean): void {
    setConfirmed((previous) => previous.map((item, position) => (position === index ? value : item)));
  }

  function reveal(): void {
    setRevealed(true);
    if (!askPassword) {
      onReveal();
      return;
    }
    // The field empties at once: a wrong password is typed again, a right one is not kept.
    onReveal(password);
    setPassword('');
  }

  return (
    <PasskeySheet title={t('Export recovery phrase')} onClose={onClose} busy={busy} returnFocus={returnFocus}>
      {/* With the password field, a failure shows under that field instead, next to the button that caused it. */}
      {note && !(askPassword && !shown) && (
        <p ref={scrollIntoViewOnMount} role="alert" className="my-3 scroll-mt-[84px] text-dfxRedBlue-400">
          {t(note)}
        </p>
      )}
      {shown ? (
        <>
          <h3 ref={focusOnMount} tabIndex={-1} className="mt-2 text-base font-semibold focus-visible:outline-none">
            {t('Your 12 recovery words')}
          </h3>
          <ol data-testid="passkey-recovery-words" className="my-4 grid select-none grid-cols-2 gap-2">
            {shown.map((word, index) => (
              <li
                key={index}
                className="grid grid-cols-[20px_1fr] gap-2 rounded-[12px] bg-dfxGray-300 p-3 font-mono text-base leading-[1.43]"
              >
                <span className="text-right text-xs leading-[1.33] text-dfxBlue-400 [font-family:var(--passkey-font)]">
                  {index + 1}
                </span>{' '}
                {word}
              </li>
            ))}
          </ol>
          {afterWords}
          <div
            data-testid="passkey-recovery-reminder"
            role="note"
            className="rounded-[16px] bg-[#eef2f8] p-4 text-sm leading-[1.43]"
          >
            <b className="block font-semibold">{t('Before you close this window')}</b>
            {t(
              'Write the words down on paper in this order and check each one. Do not copy them, take a screenshot or store them on a device. Keep the paper safe and never show it to anyone. DFX will never ask for these words.',
            )}
          </div>
          <button
            className={`${button} mt-5 w-full bg-dfxBlue-800 text-white disabled:bg-dfxGray-400 disabled:text-dfxGray-800`}
            disabled={busy}
            onClick={onDone}
          >
            {t('Done')}
          </button>
        </>
      ) : (
        <>
          <p className="my-3 text-sm leading-[1.43] text-dfxGray-800">
            {t(
              'Your 12 recovery words are the master key to this wallet. Read each point and confirm it. Only then can you show the words.',
            )}
          </p>
          <fieldset data-testid="passkey-recovery-warnings">
            <legend className="mb-2 text-sm font-semibold leading-[1.43]">{t('Before you continue')}</legend>
            <ol className="flex flex-col gap-2">
              {WARNINGS.map((warning, index) => (
                <li key={warning.label} className="rounded-[16px] bg-dfxGray-300 px-4 py-3">
                  <label className="flex min-h-11 items-start gap-3 text-base leading-[1.5]">
                    <input
                      type="checkbox"
                      className="h-[22px] w-[22px] shrink-0 accent-dfxBlue-800"
                      checked={confirmed[index]}
                      disabled={busy || revealed}
                      onChange={(event) => confirm(index, event.target.checked)}
                    />
                    <span>
                      <b className="block font-semibold">{t(warning.label)}</b>{' '}
                      <span className="mt-1 block text-sm leading-[1.43] text-dfxBlue-400">{t(warning.detail)}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ol>
          </fieldset>
          <p id="passkey-words-reveal-hint" className="mt-4 text-sm leading-[1.43] text-dfxGray-800">
            {t(
              askPassword
                ? PASSKEY_WORDS_PASSWORD_HINT
                : 'Next, you confirm with your passkey. The words then appear on this screen.',
            )}
          </p>
          {askPassword ? (
            <div className="mt-3 grid gap-2">
              <label htmlFor="passkey-words-password" className="text-sm font-semibold leading-[1.43]">
                {t('Password')}
              </label>
              <input
                id="passkey-words-password"
                type="password"
                autoComplete="current-password"
                spellCheck={false}
                value={password}
                disabled={busy}
                onChange={(event) => setPassword(event.target.value)}
                className="h-[52px] rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base leading-[1.5] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800"
              />
              {note && (
                <p role="alert" className="text-sm leading-[1.43] text-dfxRedBlue-400">
                  {t(note)}
                </p>
              )}
            </div>
          ) : null}
          <div className="mt-4 grid grid-cols-[1fr_1.4fr] gap-2">
            <button className={`${button} border border-dfxGray-500 bg-white`} disabled={busy} onClick={onClose}>
              {t('Cancel')}
            </button>
            <button
              className={`${button} bg-dfxBlue-800 text-white disabled:bg-dfxGray-400 disabled:text-dfxGray-800`}
              aria-describedby="passkey-words-reveal-hint"
              disabled={!allConfirmed || passwordMissing || busy}
              onClick={reveal}
            >
              {t('Show recovery phrase')}
            </button>
          </div>
        </>
      )}
    </PasskeySheet>
  );
}
