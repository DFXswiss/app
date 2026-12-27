import { useLayoutEffect, useRef, type JSX, type ReactNode } from 'react';
import './wallet-trade-kit.css';

// The densest step of a trade screen; each step shrinks the type and spacing and hides one more repetition. Step 4 is
// the compact step. When even it does not fit, at any size and orientation, the content area scrolls instead of
// cutting anything off (owner decision of 2026-12-21): the limit is measured, never a fixed height. The title bar and
// the primary action stay in sight, and the document itself never scrolls.
export const MAX_DENSITY = 4;
// The smallest size a long amount shrinks to before it may wrap nothing more.
const MIN_FIT_TEXT_PX = 14;
// The parts whose size the screen watches besides its own: the amounts and the units beside them.
const FIT_WATCHED = '[data-fit-text], .wtk-unit';

// Whether the visible area is smaller than the window (the on-screen keyboard), the condition of visibleTop and
// visibleBottom: the visual viewport at scale 1 lower than the window.
function visibleAreaShrunk(): boolean {
  const viewport = window.visualViewport;
  return Boolean(viewport && viewport.scale === 1 && Math.round(viewport.height) < window.innerHeight);
}

// The bottom of the area the customer sees, in layout-viewport coordinates: the visual viewport's offsetTop plus its
// height where it is smaller than the window (the on-screen keyboard), else the window. Scale other than 1 is pinch zoom
// and does not clip (as sendStageFrameBox of passkey-transfer.tsx).
export function visibleBottom(): number {
  const viewport = window.visualViewport;
  if (visibleAreaShrunk()) {
    const shrunk = viewport as VisualViewport;
    return Math.min(window.innerHeight, shrunk.offsetTop + shrunk.height);
  }
  return window.innerHeight;
}

// The top of the area the customer sees, in layout-viewport coordinates: the visual viewport's offsetTop where it is
// smaller than the window (the on-screen keyboard scrolled it), else 0 (as visibleBottom).
export function visibleTop(): number {
  const viewport = window.visualViewport;
  if (visibleAreaShrunk()) return Math.max(0, (viewport as VisualViewport).offsetTop);
  return 0;
}

// The frame of the fitted page around the screen (main.passkey-fit-main of the wallet's bank purchase,
// wallet-transfer.css) fills exactly the visible area while the on-screen keyboard shrinks the visual viewport: its top
// edge at the visible top (moved there with translateY from where its CSS puts it, measured without that move), so the
// title bar and its Back stay in sight when the browser scrolls the visual viewport down, and its height down to the
// visible bottom, so the pinned primary action stays in sight above the keyboard. The move never reaches below the
// window, so the document does not scroll. Without the keyboard the frame's CSS height and place count again (as
// bindSendStageFrame of passkey-transfer.tsx does for the send stage). A screen outside that frame changes nothing.
export function fitFrameToViewport(root: HTMLElement): void {
  const frame = root.closest<HTMLElement>('main.passkey-fit-main');
  if (!frame) return;
  if (!visibleAreaShrunk()) {
    releaseFrame(root);
    return;
  }
  frame.style.removeProperty('transform');
  const top = visibleTop();
  frame.style.transform = `translateY(${top - frame.getBoundingClientRect().top}px)`;
  frame.style.height = `${Math.max(0, visibleBottom() - top)}px`;
}

// The frame's CSS height and place again, when the screen leaves or the keyboard closes.
export function releaseFrame(root: HTMLElement): void {
  const frame = root.closest<HTMLElement>('main.passkey-fit-main');
  frame?.style.removeProperty('height');
  frame?.style.removeProperty('transform');
}

// The layers of the sliding selection (passkey-glass-motion.ts), laid over a segment while it moves: they are no part of
// the layout, so they neither count as overflow nor ask for a fit.
const LENS_LAYER = '[data-glass-lens-layer]';

// Whether a change of the content touches the layout: anything but the layers of the sliding selection.
export function changesLayout(records: readonly MutationRecord[]): boolean {
  const inLens = (node: Node) => node instanceof Element && node.closest(LENS_LAYER) !== null;
  return !records.every(({ target, addedNodes, removedNodes }) => {
    const nodes = [...Array.from(addedNodes), ...Array.from(removedNodes)];
    return inLens(target) || (nodes.length > 0 && nodes.every(inLens));
  });
}

// By how many pixels the screen overflows: the page itself, and every shown element of the screen that reaches below
// or right of it or of the visible area. 0 or less fits.
export function overflowOf(root: HTMLElement): number {
  const page = document.scrollingElement;
  const box = root.getBoundingClientRect();
  const frame = { bottom: Math.min(box.bottom, visibleBottom()), right: Math.min(box.right, window.innerWidth) };
  let worst = Math.max(
    page ? page.scrollHeight - window.innerHeight : 0,
    page ? page.scrollWidth - window.innerWidth : 0,
    root.scrollHeight - root.clientHeight,
    root.scrollWidth - root.clientWidth,
  );
  // An open menu lies over the screen and turns upwards where it lacks room (UnitMenu); it is no part of the layout.
  root.querySelectorAll<HTMLElement>('*').forEach((element) => {
    if (element.closest(`.wtk-menu, ${LENS_LAYER}`)) return;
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

// Fits the screen: from the loosest step on, one step denser while it overflows. Written straight to the element, so
// a fit never renders the screen again. Still too high on the densest step, whatever the size of the window, the
// content area scrolls (`data-scroll`).
export function fitScreen(root: HTMLElement): number {
  let density = 0;
  root.dataset.density = '0';
  delete root.dataset.scroll;
  fitTexts(root);
  while (density < MAX_DENSITY && overflowOf(root) > 1) {
    density += 1;
    root.dataset.density = String(density);
    fitTexts(root);
  }
  if (overflowOf(root) > 1) root.dataset.scroll = 'true';
  return density;
}

// The size of an element as the fit left it, to the hundredth of a pixel.
export function boxKey(element: Element): string {
  const box = element.getBoundingClientRect();
  return `${Math.round(box.width * 100)}x${Math.round(box.height * 100)}`;
}

// The event the screen's root (.wtk-fit) gets after every finished fit: what lies over the screen and is placed by its
// layout (the open menu of a unit, UnitMenu of trade-parts.tsx) measures again once the density step is set.
export const FITTED_EVENT = 'wtk-fitted';

// Fits the frame to the visible area and the screen to the frame, notes the size the fit left the screen and every
// watched part at, and tells the root that the fit is done (FITTED_EVENT, once per fit).
export function fitAndRecord(root: HTMLElement, fitted: WeakMap<Element, string>): void {
  fitFrameToViewport(root);
  fitScreen(root);
  fitted.set(root, boxKey(root));
  root.querySelectorAll(FIT_WATCHED).forEach((part) => fitted.set(part, boxKey(part)));
  root.dispatchEvent(new Event(FITTED_EVENT));
}

// Whether a ResizeObserver call only reports the sizes the last fit itself left: then nothing changed from outside,
// and a refit would only answer the fit's own changes - the loop of a layout that never comes to rest, where every fit
// moves the parts it watches and the observer asks for the next fit. A call without entries counts as a change.
export function onlyOwnSizes(
  entries: readonly { target: Element }[] | undefined,
  fitted: WeakMap<Element, string>,
): boolean {
  return (
    entries !== undefined &&
    entries.length > 0 &&
    entries.every((entry) => fitted.get(entry.target) === boxKey(entry.target))
  );
}

// Lets the observer watch the amounts and units of the screen it does not watch yet. Observing a part again would reset
// its last size, so the observer would report it once more and ask for a refit after every render.
export function watchParts(root: HTMLElement, observer: ResizeObserver | undefined, watched: WeakSet<Element>): void {
  if (!observer) return;
  root.querySelectorAll(FIT_WATCHED).forEach((part) => {
    if (watched.has(part)) return;
    watched.add(part);
    observer.observe(part);
  });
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
  // The content stands on top, under the title bar, not in the optical middle (the sign-in states of a trade page,
  // walletTradeFrame of wallet-trade.tsx); the buttons stay pinned at the bottom.
  top?: boolean;
  testId?: string;
}

// A trade screen that never scrolls: the content in the optical middle between the title bar and the buttons, two
// parts of free space above it and three below, which give way first; then the screen gets denser in steps
// (fitScreen) after every render and every change of its size.
export function FitScreen({ main, side, actions, qr = false, top = false, testId }: FitScreenProps): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  const sizes = useRef<ResizeObserver | undefined>(undefined);
  // The parts the observer watches already (watchParts).
  const watched = useRef(new WeakSet<Element>());
  // The sizes the last fit left the screen and its watched parts at (onlyOwnSizes).
  const fitted = useRef(new WeakMap<Element, string>());

  // After every render: fit, and watch the size of the amounts and their units, whose room changes without the
  // screen's size (an icon that arrives after the fit).
  useLayoutEffect(() => {
    const element = root.current as HTMLDivElement;
    fitAndRecord(element, fitted.current);
    watchParts(element, sizes.current, watched.current);
  });

  useLayoutEffect(() => {
    const element = root.current as HTMLDivElement;
    // One fit in the next frame for any number of triggers: a fit inside an observer's callback would change the
    // sizes it observes while the browser still delivers them.
    let frame = 0;
    // A trigger that comes after the screen is gone (the fonts' promise, a last observer call) fits nothing.
    let disposed = false;
    const refit = () => {
      if (frame || disposed) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (!disposed) fitAndRecord(element, fitted.current);
      });
    };
    // The observer refits only for a size that changed from outside, never for the sizes the fit itself left.
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver((entries) => {
            if (!onlyOwnSizes(entries, fitted.current)) refit();
          });
    sizes.current = observer;
    observer?.observe(element);
    watchParts(element, observer, watched.current);
    // A part that renders on its own (the details that open, a notice that comes) changes the content, not the size.
    const content = new MutationObserver((records) => {
      if (changesLayout(records)) refit();
    });
    content.observe(element, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', refit);
    // The on-screen keyboard changes the visible area, not the window (bindSendStageFrame of passkey-transfer.tsx).
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', refit);
    viewport?.addEventListener('scroll', refit);
    // A font face loads when a text first needs it (a weight, a size step) and changes the widths after the fit.
    const fonts = document.fonts as FontFaceSet | undefined;
    void fonts?.ready.then(refit);
    fonts?.addEventListener?.('loadingdone', refit);
    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      releaseFrame(element);
      observer?.disconnect();
      content.disconnect();
      window.removeEventListener('resize', refit);
      viewport?.removeEventListener('resize', refit);
      viewport?.removeEventListener('scroll', refit);
      fonts?.removeEventListener?.('loadingdone', refit);
    };
  }, []);

  return (
    <div
      ref={root}
      className="wtk-fit"
      data-density="0"
      data-qr={qr || undefined}
      data-top={top || undefined}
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
