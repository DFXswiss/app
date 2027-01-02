import {
  checkRecoveryWord,
  pickRecoveryChallenge,
  RECOVERY_CHALLENGE_SIZE,
  recoveryWordOptions,
} from '@dfx.swiss/wallet';
import { Fragment, useCallback, useContext, useEffect, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { PasskeyPasswordUsername } from './passkey-password';
import PasskeySheet, { SheetPageContext } from './passkey-sheet';
import { CoveredWords, WORDS_POINTS, WordsPoints } from './passkey-words-page';

// The voluntary self-check after the words were shown (gap analysis M-22): a few positions, each answered by choosing
// among words of the same list (nothing is typed, so no keyboard learns a word). It is only an offer: Done closes the
// sheet at any point, nothing is stored or sent, and a wrong answer only says so.
interface SelfCheck {
  positions: number[];
  // Index into positions; equal to positions.length once every asked word was right.
  step: number;
  options: string[];
  // Number of choices made so far; keys the feedback so every answer is announced.
  answers: number;
  // Whether any choice was wrong: then the end does not claim that every checked word was right at once.
  missed: boolean;
  result?: 'right' | 'wrong';
}

interface PasskeyWordsSheetProps {
  words?: string[];
  note?: string;
  busy: boolean;
  returnFocus?: HTMLElement | null;
  // A password wallet (a passkey without PRF): the words open with the password of the wallet, entered here, instead
  // of the passkey. The password goes straight to onReveal and is not kept by the sheet after the click.
  askPassword?: boolean;
  // wallet-api account of the wallet, the username the password manager saves the password under.
  accountId?: string;
  onReveal: (password?: string) => void;
  onDone: () => void;
  onClose: () => void;
}

export const PASSKEY_WORDS_PASSWORD_HINT =
  'Next, enter the password of this wallet. The words then appear on this screen.';

// The recovery words are offered only through this sheet, or the page of the glass design (passkey-words-page.tsx),
// and only on request in the settings of the open wallet. Nothing reminds of or requires this backup, on purpose (a business decision, not a
// defect; see "No forced backup in the DFX Web Wallet" in CONTRIBUTING.md).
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
  note,
  busy,
  returnFocus,
  askPassword = false,
  accountId,
  onReveal,
  onDone,
  onClose,
}: PasskeyWordsSheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const page = useContext(SheetPageContext);
  // Lives only as long as this sheet: closing or cancelling unmounts it and every confirmation is gone.
  const [confirmed, setConfirmed] = useState<boolean[]>(() => (page ? WORDS_POINTS : WARNINGS).map(() => false));
  const [revealed, setRevealed] = useState(false);
  const [check, setCheck] = useState<SelfCheck>();
  // On a page the words appear only after a tap on their cover.
  const [covered, setCovered] = useState(true);
  const [password, setPassword] = useState('');
  const allConfirmed = confirmed.every(Boolean);
  const passwordMissing = askPassword && password === '';
  // The font of the words is asked for before they are there: from the reveal on, this page requests nothing for them.
  useEffect(() => {
    const fonts = document.fonts as FontFaceSet | undefined;
    if (page) fonts?.load("16px 'Source Code Pro'").catch(() => undefined);
  }, [page]);
  // Words that arrive without a confirmed reveal on this sheet are never shown.
  const shown = revealed ? words : undefined;
  // Return from the checklist's scroll position before focusing the words below the sticky header.
  const focusOnMount = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const sheet = node.closest<HTMLElement>('[role="dialog"]');
    if (sheet) sheet.scrollTop = 0;
    // On a page the browser scrolls to the heading itself.
    node.focus({ preventScroll: sheet !== null });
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
    setCheck(undefined);
    if (!askPassword) {
      onReveal();
      return;
    }
    // The field empties at once: a wrong password is typed again, a right one is not kept.
    onReveal(password);
    setPassword('');
  }

  function startCheck(list: string[]): void {
    const positions = pickRecoveryChallenge(list, Math.min(RECOVERY_CHALLENGE_SIZE, list.length));
    setCheck({ positions, step: 0, options: recoveryWordOptions(list, positions[0]), answers: 0, missed: false });
  }

  function answer(list: string[], current: SelfCheck, option: string): void {
    const answers = current.answers + 1;
    if (!checkRecoveryWord(list, current.positions[current.step], option)) {
      setCheck({ ...current, answers, missed: true, result: 'wrong' });
      return;
    }
    const step = current.step + 1;
    const options = step < current.positions.length ? recoveryWordOptions(list, current.positions[step]) : [];
    setCheck({ ...current, step, options, answers, result: 'right' });
  }

  const againButton = (
    <button
      key="again"
      className={`${button} border border-dfxGray-500 bg-white`}
      disabled={busy}
      onClick={() => setCheck(undefined)}
    >
      {t('Show the words again')}
    </button>
  );
  const doneButton = (
    <button
      key="done"
      className={`${button} bg-dfxBlue-800 text-white disabled:bg-dfxGray-400 disabled:text-dfxGray-800`}
      disabled={busy}
      onClick={onDone}
    >
      {t('Done')}
    </button>
  );

  return (
    <PasskeySheet
      title={t(page ? 'Recovery words' : 'Export recovery phrase')}
      onClose={onClose}
      busy={busy}
      returnFocus={returnFocus}
      onBack={shown && check ? () => setCheck(undefined) : undefined}
    >
      {/* With the password field, a failure shows under that field instead, next to the button that caused it. */}
      {note && !(askPassword && !shown) && (
        <p ref={scrollIntoViewOnMount} role="alert" className="my-3 scroll-mt-[84px] text-dfxRedBlue-400">
          {t(note)}
        </p>
      )}
      {/* Keyed fragments: switching between the words and the check mounts a new heading, which takes the focus
          (the clicked button is gone after the switch). */}
      {shown && check ? (
        <Fragment key="check">
          <h3 ref={focusOnMount} tabIndex={-1} className="mt-2 text-base font-semibold focus-visible:outline-none">
            {t('Check your words')}
          </h3>
          <p className="my-3 text-sm leading-[1.43] text-dfxGray-800">
            {t('Look at your paper, not at a screen, and choose the word at each position. You can stop at any time.')}
          </p>
          {check.step < check.positions.length ? (
            <fieldset data-testid="passkey-recovery-check" disabled={busy}>
              <legend
                key={check.step}
                ref={check.step > 0 ? focusOnMount : undefined}
                tabIndex={-1}
                className="mb-2 text-[15px] font-semibold focus-visible:outline-none"
              >
                {t('Word no. {{position}}?', { position: String(check.positions[check.step]) })}
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {check.options.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={`${button} border border-dfxGray-500 bg-white font-mono`}
                    onClick={() => answer(shown, check, option)}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : (
            <p
              ref={focusOnMount}
              tabIndex={-1}
              data-testid="passkey-recovery-check-passed"
              className="text-[15px] font-semibold focus-visible:outline-none"
            >
              {check.missed
                ? t('You found every word, but not all at the first try. Correct those words on your paper.')
                : t('All words you checked are correct.')}
            </p>
          )}
          <p
            data-testid="passkey-recovery-check-feedback"
            role="status"
            className="mt-3 min-h-[20px] text-sm leading-[1.43]"
          >
            {/* A new node per answer, so a screen reader announces a second wrong answer as well. */}
            {check.result === 'wrong' && (
              <span key={check.answers} className="text-dfxRedBlue-400">
                {t('That is not right. Look at your paper again.')}
              </span>
            )}
            {check.result === 'right' && check.step < check.positions.length && (
              <span key={check.answers}>{t('Correct.')}</span>
            )}
          </p>
          <div className={page ? 'passkey-step-actions grid gap-2' : 'mt-4 grid grid-cols-[1fr_1.4fr] gap-2'}>
            {page ? [doneButton, againButton] : [againButton, doneButton]}
          </div>
        </Fragment>
      ) : shown && page ? (
        <Fragment key="words">
          <p ref={focusOnMount} tabIndex={-1} className="text-base leading-[1.5] focus-visible:outline-none">
            {t('Write the words on paper in this order. No photo, no copy.')}
          </p>
          <CoveredWords words={shown} covered={covered} onUncover={() => setCovered(false)} />
          <div className="passkey-step-actions grid gap-2">
            {/* Its choices are words of the wallet, so it opens only once the words are uncovered. */}
            <button
              className={`${button} bg-dfxBlue-800 text-white`}
              disabled={busy || covered}
              onClick={() => startCheck(shown)}
            >
              {t('Check my words')}
            </button>
            <button className={`${button} border border-dfxGray-500 bg-white`} disabled={busy} onClick={onDone}>
              {t('Done')}
            </button>
          </div>
        </Fragment>
      ) : shown ? (
        <Fragment key="words">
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
          <p id="passkey-words-check-offer" className="mt-4 text-sm leading-[1.43] text-dfxGray-800">
            {t('Would you like to check that you wrote them down correctly?')}
          </p>
          <button
            className={`${button} mt-2 w-full border border-dfxGray-500 bg-white`}
            aria-describedby="passkey-words-check-offer"
            disabled={busy}
            onClick={() => startCheck(shown)}
          >
            {t('Check my words')}
          </button>
          <button
            className={`${button} mt-2 w-full bg-dfxBlue-800 text-white disabled:bg-dfxGray-400 disabled:text-dfxGray-800`}
            disabled={busy}
            onClick={onDone}
          >
            {t('Done')}
          </button>
        </Fragment>
      ) : (
        <Fragment key="warnings">
          {page ? (
            <>
              <p className="mb-4 text-base leading-[1.5]">
                {t('These 12 words are the master key to your wallet. Confirm each point.')}
              </p>
              <WordsPoints
                confirmed={confirmed}
                disabled={busy || revealed}
                askPassword={askPassword}
                onConfirm={confirm}
              />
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
                          <span className="mt-1 block text-sm leading-[1.43] text-dfxBlue-400">
                            {t(warning.detail)}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ol>
              </fieldset>
            </>
          )}
          {/* On its page the words follow the main button; only the password that comes first is named. */}
          {(!page || askPassword) && (
            <p id="passkey-words-reveal-hint" className="mt-4 text-sm leading-[1.43] text-dfxGray-800">
              {t(
                askPassword
                  ? PASSKEY_WORDS_PASSWORD_HINT
                  : 'Next, you confirm with your passkey. The words then appear on this screen.',
              )}
            </p>
          )}
          {askPassword ? (
            <div className="mt-3 grid gap-2">
              <PasskeyPasswordUsername accountId={accountId} />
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
          <div className={page ? 'passkey-step-actions grid' : 'mt-4 grid grid-cols-[1fr_1.4fr] gap-2'}>
            {/* On a page, Back of its bar leaves. */}
            {!page && (
              <button className={`${button} border border-dfxGray-500 bg-white`} disabled={busy} onClick={onClose}>
                {t('Cancel')}
              </button>
            )}
            <button
              className={`${button} bg-dfxBlue-800 text-white disabled:bg-dfxGray-400 disabled:text-dfxGray-800`}
              aria-describedby={page && !askPassword ? undefined : 'passkey-words-reveal-hint'}
              disabled={!allConfirmed || passwordMissing || busy}
              onClick={reveal}
            >
              {t(page ? 'Show words' : 'Show recovery phrase')}
            </button>
          </div>
        </Fragment>
      )}
    </PasskeySheet>
  );
}
