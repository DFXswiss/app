import { useEffect, useState, type RefObject } from 'react';

const summaryOf = (details: Element) => details.querySelector(':scope > summary');

// Whether an element is drawn: `display` counts for all that is inside, `visibility` is inherited, and a closed
// `details` shows its summary alone.
function isShown(element: HTMLElement): boolean {
  if (getComputedStyle(element).visibility === 'hidden') return false;
  for (let at: HTMLElement | null = element; at; at = at.parentElement) {
    if (getComputedStyle(at).display === 'none') return false;
    const around = at.parentElement;
    if (around instanceof HTMLDetailsElement && !around.open && summaryOf(around) !== at) return false;
  }
  return true;
}

const STOPS =
  'a[href], button, input, select, textarea, details > summary, iframe, audio[controls], video[controls], ' +
  '[contenteditable]:not([contenteditable="false"]), [tabindex]';

// Whether the Tab key stops at an element of STOPS: its `tabindex` decides where it has one, and of a `details` only the
// first summary opens it.
function isInOrder(element: HTMLElement): boolean {
  if (element.hasAttribute('tabindex')) return element.tabIndex >= 0;
  return !element.matches('summary') || summaryOf(element.parentElement as HTMLElement) === element;
}

// Every element the Tab key stops at, in their order: what is shown and can be used, and of a radio group only the
// chosen one, or its first while none is.
function stopsOf(surface: HTMLElement): HTMLElement[] {
  const stops = Array.from(surface.querySelectorAll<HTMLElement>(STOPS)).filter(
    (element) => isInOrder(element) && !element.matches(':disabled') && isShown(element),
  );
  const radios = stops.filter(
    (element): element is HTMLInputElement => element instanceof HTMLInputElement && element.type === 'radio',
  );
  const stopOfGroup = ({ name, form }: HTMLInputElement) => {
    const group = radios.filter((radio) => radio.name === name && radio.form === form);
    return group.find(({ checked }) => checked) ?? group[0];
  };
  return stops.filter((element) => {
    const radio = radios.find((other) => other === element);
    return !radio?.name || stopOfGroup(radio) === radio;
  });
}

// Every overlay goes through src/components/modal.tsx, which names its surface so. The one that opened last is the last.
const SURFACE = '[data-testid="modal-surface"]';
const isTopmost = (surface: HTMLElement) => Array.from(document.querySelectorAll(SURFACE)).pop() === surface;

/**
 * Keeps the focus on the surface that holds `content`, from the moment `content` enters the page until it leaves. It
 * starts on the first stop, the close button, unless a field takes the cursor itself, and returns where it was. While
 * nothing on the surface can take it, `content` has it, so no key reaches the page behind. An overlay above is left alone.
 */
export function useKeptFocus(content: RefObject<HTMLElement | null>): void {
  // Read before the surface is in the page, where a field of it may take the focus at once.
  const [before] = useState(() => document.activeElement as HTMLElement);

  useEffect(() => {
    const own = content.current as HTMLElement;
    const surface = own.closest(SURFACE) as HTMLElement;
    const enter = (stops: HTMLElement[]) => (stops[0] ?? own).focus();
    if (!surface.contains(document.activeElement)) enter(stopsOf(surface));

    const keepInside = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !isTopmost(surface)) return;
      const stops = event.shiftKey ? stopsOf(surface).reverse() : stopsOf(surface);
      const active = document.activeElement as HTMLElement;
      // While a stop follows on the surface, the browser moves the focus to it.
      const ahead = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
      if (surface.contains(active) && stops.some((stop) => active.compareDocumentPosition(stop) & ahead)) return;
      event.preventDefault();
      enter(stops);
    };
    document.addEventListener('keydown', keepInside);
    return () => {
      document.removeEventListener('keydown', keepInside);
      if (before.isConnected) before.focus();
    };
  }, [before, content]);
}
