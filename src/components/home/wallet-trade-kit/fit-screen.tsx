import { useLayoutEffect, useRef, type JSX, type ReactNode } from 'react';
import './wallet-trade-kit.css';

// The densest step of a trade screen; each step shrinks the type and spacing and hides one more repetition.
export const MAX_DENSITY = 3;
// The smallest size a long amount shrinks to before it may wrap nothing more.
const MIN_FIT_TEXT_PX = 14;
// The parts whose size the screen watches besides its own: the amounts and the units beside them.
const FIT_WATCHED = '[data-fit-text], .wtk-unit';

// By how many pixels the screen overflows: the page itself, and every shown element of the screen that reaches below
// or right of it or of the window. 0 or less fits.
export function overflowOf(root: HTMLElement): number {
  const page = document.scrollingElement;
  const box = root.getBoundingClientRect();
  const frame = { bottom: Math.min(box.bottom, window.innerHeight), right: Math.min(box.right, window.innerWidth) };
  let worst = Math.max(
    page ? page.scrollHeight - window.innerHeight : 0,
    page ? page.scrollWidth - window.innerWidth : 0,
    root.scrollHeight - root.clientHeight,
    root.scrollWidth - root.clientWidth,
  );
  // An open menu lies over the screen and turns upwards where it lacks room (UnitMenu); it is no part of the layout.
  root.querySelectorAll<HTMLElement>('*').forEach((element) => {
    if (element.closest('.wtk-menu')) return;
    const box = element.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) return;
    worst = Math.max(worst, box.bottom - frame.bottom, box.right - frame.right);
  });
  return worst;
}

// Every text marked `data-fit-text` (an amount, an IBAN) gets smaller until it shows whole on one line, never cut off,
// not below its `data-fit-min` (14px without). One marked `data-fit-wrap` that is still too long at that size may
// break (`data-wrapped`, where its own CSS says how).
export function fitTexts(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-fit-text]').forEach((element) => {
    element.style.fontSize = '';
    delete element.dataset.wrapped;
    const min = Number(element.dataset.fitMin ?? MIN_FIT_TEXT_PX);
    let size = parseFloat(window.getComputedStyle(element).fontSize);
    const overflows = () => element.scrollWidth > element.clientWidth + 1;
    while (overflows() && size > min) {
      size -= 1;
      element.style.fontSize = `${size}px`;
    }
    if (overflows() && element.dataset.fitWrap !== undefined) element.dataset.wrapped = 'true';
  });
}

// Below this window height a phone held across may let the content area scroll (a screen with `compact`), once even
// the compact step does not fit; nothing is ever cut off, and a phone held upright never scrolls.
export const SCROLL_BELOW_PX = 320;

// Fits the screen: from the loosest step on, one step denser while it overflows. Written straight to the element, so
// a fit never renders the screen again. With `compact`, a screen that still overflows on the densest step gets one
// more, compact step (`data-compact`), and a phone held across lower than SCROLL_BELOW_PX that still overflows then
// lets its content area scroll (`data-scroll`).
export function fitScreen(root: HTMLElement, compact = false): number {
  let density = 0;
  root.dataset.density = '0';
  delete root.dataset.compact;
  delete root.dataset.scroll;
  fitTexts(root);
  while (density < MAX_DENSITY && overflowOf(root) > 1) {
    density += 1;
    root.dataset.density = String(density);
    fitTexts(root);
  }
  if (compact && overflowOf(root) > 1) {
    root.dataset.compact = 'true';
    fitTexts(root);
    const across = window.innerWidth > window.innerHeight;
    if (across && window.innerHeight < SCROLL_BELOW_PX && overflowOf(root) > 1) root.dataset.scroll = 'true';
  }
  return density;
}

interface FitScreenProps {
  // The content of the screen: the cards or the summary (the left column when the phone is held across).
  main: ReactNode;
  // What follows the content: the exchange rate, notices (the right column when the phone is held across).
  side?: ReactNode;
  // The buttons at the bottom.
  actions: ReactNode;
  // The QR code takes the room of the spacing.
  qr?: boolean;
  // One more, compact step for very low windows, and below SCROLL_BELOW_PX across the scroll of the content area
  // (fitScreen).
  compact?: boolean;
  testId?: string;
}

// A trade screen that never scrolls: the content in the optical middle between the title bar and the buttons, two
// parts of free space above it and three below, which give way first; then the screen gets denser in steps
// (fitScreen) after every render and every change of its size.
export function FitScreen({ main, side, actions, qr = false, compact = false, testId }: FitScreenProps): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  const sizes = useRef<ResizeObserver>();

  // After every render: fit, and watch the size of the amounts and their units, whose room changes without the
  // screen's size (an icon that arrives after the fit).
  useLayoutEffect(() => {
    const element = root.current as HTMLDivElement;
    fitScreen(element, compact);
    element.querySelectorAll(FIT_WATCHED).forEach((part) => sizes.current?.observe(part));
  });

  useLayoutEffect(() => {
    const element = root.current as HTMLDivElement;
    // One fit in the next frame for any number of triggers: a fit inside an observer's callback would change the
    // sizes it observes while the browser still delivers them.
    let frame = 0;
    const refit = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        // The screen's own mark, so a refit reads the `compact` of its newest render.
        fitScreen(element, element.dataset.allowCompact === 'true');
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(refit);
    sizes.current = observer;
    observer?.observe(element);
    element.querySelectorAll(FIT_WATCHED).forEach((part) => observer?.observe(part));
    // A part that renders on its own (the details that open, a notice that comes) changes the content, not the size.
    const content = new MutationObserver(refit);
    content.observe(element, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', refit);
    // A font face loads when a text first needs it (a weight, a size step) and changes the widths after the fit.
    const fonts = document.fonts as FontFaceSet | undefined;
    void fonts?.ready.then(refit);
    fonts?.addEventListener?.('loadingdone', refit);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      content.disconnect();
      window.removeEventListener('resize', refit);
      fonts?.removeEventListener?.('loadingdone', refit);
    };
  }, []);

  return (
    <div
      ref={root}
      className="wtk-fit"
      data-density="0"
      data-qr={qr || undefined}
      data-allow-compact={compact || undefined}
      data-testid={testId}
    >
      <div className="wtk-body">
        <div className="wtk-col">
          <div className="wtk-space-top" />
          {main}
        </div>
        <div className="wtk-col">
          {side}
          <div className="wtk-space-bottom" />
          <div className="wtk-actions">{actions}</div>
        </div>
      </div>
    </div>
  );
}
