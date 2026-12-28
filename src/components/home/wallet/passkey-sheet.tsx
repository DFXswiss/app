import { PropsWithChildren, useContext, useEffect, useId, useLayoutEffect, useRef, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { GlassDesignContext } from './passkey-glass/context';

// The dialog is focused on open unless a child, such as an auto-focused field, already has the cursor.
export function focusSheetUnlessInside(node: HTMLElement | null): void {
  if (node !== null && !node.contains(document.activeElement)) node.focus();
}

export default function PasskeySheet({
  title,
  onClose,
  busy,
  returnFocus,
  choice,
  mark = '',
  children,
}: PropsWithChildren<{
  title: string;
  onClose: () => void;
  busy?: boolean;
  returnFocus?: HTMLElement | null;
  choice?: { trigger: HTMLButtonElement; closing: boolean };
  // A class that names the sheet for its styles.
  mark?: string;
}>): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const { translate } = useSettingsContext();
  const dialog = useRef<HTMLDivElement>(null);
  // An id of its own per sheet: the question before replacing another DFX login can open over another sheet, and each
  // dialog keeps the name of its own title.
  const titleId = useId();
  const close = useRef(onClose);
  const focusTarget = useRef(returnFocus);
  close.current = onClose;
  const trigger = choice?.trigger;
  const closing = choice?.closing;
  useLayoutEffect(() => {
    if (!trigger) return;
    const panel = dialog.current as HTMLDivElement;
    const from = trigger.getBoundingClientRect();
    const to = panel.getBoundingClientRect();
    panel.style.setProperty('--choice-x', `${from.left - to.left}px`);
    panel.style.setProperty('--choice-y', `${from.top - to.top}px`);
    panel.style.setProperty('--choice-width', `${from.width}px`);
    panel.style.setProperty('--choice-height', `${from.height}px`);
  }, [trigger]);
  useEffect(() => {
    if (closing) return;
    const previous =
      focusTarget.current === undefined ? (document.activeElement as HTMLElement | null) : focusTarget.current;
    focusSheetUnlessInside(dialog.current);
    function keydown(event: KeyboardEvent) {
      if (event.key === 'Escape') close.current();
      if (event.key !== 'Tab' || !dialog.current) return;
      const items = Array.from(
        dialog.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]',
        ),
      ).filter((item) => !item.closest('[inert]'));
      if (!items.length) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (previous?.isConnected) previous.focus();
    };
  }, [closing]);
  return (
    <div
      aria-hidden={closing}
      data-glass={choice && (choice.closing ? 'choice-out' : 'choice-in')}
      className="fixed inset-0 z-50 flex items-end justify-center bg-[rgba(7,36,64,0.5)] sm:items-center sm:p-5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          if (choice) event.preventDefault();
          onClose();
        }
      }}
    >
      <div
        ref={dialog}
        inert={closing}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`${mark} max-h-[92vh] w-full overflow-y-auto rounded-t-[20px] bg-white text-left text-dfxBlue-800 sm:max-h-[86vh] sm:w-[520px] sm:max-w-[calc(100%-40px)] sm:rounded-[20px]`.trim()}
      >
        <div
          className="sticky top-0 z-10 flex items-center gap-3 bg-white p-5"
          data-glass={glass ? 'sheet-head' : undefined}
        >
          <button
            data-glass={glass ? 'close' : undefined}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] border-0 p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800"
            aria-label={translate('screens/home', 'Close')}
            disabled={busy}
            onClick={onClose}
          >
            <svg
              viewBox="0 0 24 24"
              className="block h-6 w-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          <h2 id={titleId} className="min-w-0 flex-1 text-[20px] font-bold leading-[1.3]">
            {title}
          </h2>
        </div>
        <div className="px-5 pb-8">{children}</div>
      </div>
    </div>
  );
}
