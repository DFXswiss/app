import { useEffect, useState, type RefObject } from 'react';

// Whether an element is drawn: `display` counts for all that is inside, `visibility` is inherited.
function isShown(element: HTMLElement): boolean {
  if (getComputedStyle(element).visibility === 'hidden') return false;
  for (let at: HTMLElement | null = element; at; at = at.parentElement) {
    if (getComputedStyle(at).display === 'none') return false;
  }
  return true;
}

// Every element the Tab key stops at, in their order: what is shown and can be used, and of a radio group only the
// chosen one, or its first while none is.
function stopsOf(surface: HTMLElement): HTMLElement[] {
  const stops = Array.from(
    surface.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]'),
  ).filter((element) => element.tabIndex >= 0 && !element.matches(':disabled') && isShown(element));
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
 * nothing on the surface can take it, `content` has it, so no key reaches the page behind. That also holds when the element
 * that has it is switched off, hidden or taken away, as the button of a task that starts. An overlay above is left alone.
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

    let last = document.activeElement as HTMLElement;
    const remember = ({ target }: FocusEvent) => {
      last = target as HTMLElement;
    };
    surface.addEventListener('focusin', remember);
    // The browser gives the focus of an element that takes none any more to the page, at once or with its next frame.
    const restore = () => {
      const isNowhere = [document.body, last].includes(document.activeElement as HTMLElement);
      const isUsable = last.isConnected && !last.matches(':disabled') && isShown(last);
      if (isNowhere && !isUsable && isTopmost(surface)) enter(stopsOf(surface));
    };
    const changes = new MutationObserver(restore);
    changes.observe(surface, { childList: true, subtree: true, attributeFilter: ['disabled', 'hidden'] });
    return () => {
      changes.disconnect();
      surface.removeEventListener('focusin', remember);
      document.removeEventListener('keydown', keepInside);
      if (before.isConnected) before.focus();
    };
  }, [before, content]);
}
