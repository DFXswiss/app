import { useLayoutEffect, useRef, type JSX, type ReactNode } from 'react';
import './wallet-trade-kit.css';

// The densest step of a trade screen; each step shrinks the type and spacing and hides one more repetition.
export const MAX_DENSITY = 3;
// The smallest size a long amount shrinks to before it may wrap nothing more.
const MIN_FIT_TEXT_PX = 14;

// By how many pixels the screen overflows: the page itself, and every shown element of the screen that reaches below
// or right of it. 0 or less fits.
export function overflowOf(root: HTMLElement): number {
  const page = document.scrollingElement;
  const frame = root.getBoundingClientRect();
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

// Every text marked `data-fit-text` (an amount) gets smaller until it shows whole, never cut off.
export function fitTexts(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-fit-text]').forEach((element) => {
    element.style.fontSize = '';
    let size = parseFloat(window.getComputedStyle(element).fontSize);
    while (element.scrollWidth > element.clientWidth + 1 && size > MIN_FIT_TEXT_PX) {
      size -= 1;
      element.style.fontSize = `${size}px`;
    }
  });
}

// Fits the screen: from the loosest step on, one step denser while it overflows. Written straight to the element, so
// a fit never renders the screen again.
export function fitScreen(root: HTMLElement): number {
  let density = 0;
  root.dataset.density = '0';
  fitTexts(root);
  while (density < MAX_DENSITY && overflowOf(root) > 1) {
    density += 1;
    root.dataset.density = String(density);
    fitTexts(root);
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
  testId?: string;
}

// A trade screen that never scrolls: the content in the optical middle between the title bar and the buttons, two
// parts of free space above it and three below, which give way first; then the screen gets denser in steps
// (fitScreen) after every render and every change of its size.
export function FitScreen({ main, side, actions, qr = false, testId }: FitScreenProps): JSX.Element {
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (root.current) fitScreen(root.current);
  });

  useLayoutEffect(() => {
    const element = root.current as HTMLDivElement;
    const refit = () => fitScreen(element);
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(refit);
    observer?.observe(element);
    window.addEventListener('resize', refit);
    void document.fonts?.ready.then(refit);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', refit);
    };
  }, []);

  return (
    <div ref={root} className="wtk-fit" data-density="0" data-qr={qr || undefined} data-testid={testId}>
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
