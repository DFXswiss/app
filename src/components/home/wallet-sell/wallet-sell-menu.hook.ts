import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { FITTED_EVENT, visibleBottom, visibleTop } from '../wallet-trade-kit/fit-screen';
import { menuPlacement } from '../wallet-trade-kit/trade-parts';

// The menu of the sale's payout account opens at its row like the menu of a unit of the trade kit (TradeUnit and
// UnitMenu of trade-parts.tsx), never as a sheet: these two hooks give it the same closing and the same placement,
// with the kit's own rule of where a menu fits (menuPlacement) and its own reading of the visible area.

// While the menu is open, Escape (which gives the focus back to the button that opened it) and a press outside its
// anchor close it.
export function useMenuDismiss(
  open: boolean,
  close: () => void,
  button: RefObject<HTMLElement | null>,
  anchor: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!open) return;
    const onEvent = (event: Event) => {
      if (event.type === 'keydown') {
        if ((event as KeyboardEvent).key !== 'Escape') return;
        (button.current as HTMLElement).focus();
      } else if ((anchor.current as HTMLElement).contains(event.target as Node)) {
        return;
      }
      close();
    };
    document.addEventListener('keydown', onEvent);
    document.addEventListener('pointerdown', onEvent);
    return () => {
      document.removeEventListener('keydown', onEvent);
      document.removeEventListener('pointerdown', onEvent);
    };
  }, [open]);
}

export interface MenuPlace {
  up: boolean;
  maxHeight?: number;
}

// Where the open menu lies: below its row where it fits there whole, else on the side with more room and limited to
// that room, inside which it scrolls itself (menuPlacement). Measured against the visible area on opening, which also
// moves the focus to the entry `focused` names, and again whenever that room changes: the window turns or resizes, the
// on-screen keyboard opens or closes, the content area scrolls, the screen fitted its density (FITTED_EVENT). The
// listeners end with the menu.
export function useMenuPlacement(menu: RefObject<HTMLElement | null>, focused: string): MenuPlace {
  const [place, setPlace] = useState<MenuPlace>({ up: false });

  useLayoutEffect(() => {
    const element = menu.current as HTMLElement;
    const anchor = (element.closest('.wtk-anchor') ?? element.parentElement) as HTMLElement;
    const body = element.closest<HTMLElement>('.wtk-body');
    const screen = element.closest<HTMLElement>('.wtk-fit');
    const measure = () => {
      const top = Math.max(visibleTop(), body ? body.getBoundingClientRect().top : 0);
      const clip = screen?.dataset.scroll !== undefined ? body : screen;
      const bottom = Math.min(visibleBottom(), clip ? clip.getBoundingClientRect().bottom : Infinity);
      setPlace(menuPlacement(anchor.getBoundingClientRect(), element.scrollHeight, { top, bottom }));
    };
    measure();
    // The first of the selectors `focused` lists that names an entry: a selector list alone would give the first entry
    // of the menu that matches any of them, not the chosen one.
    const entries = focused.split(',').map((selector) => element.querySelector<HTMLElement>(selector.trim()));
    (entries.find((entry) => entry !== null) as HTMLElement).focus();
    const viewport = window.visualViewport;
    window.addEventListener('resize', measure);
    viewport?.addEventListener('resize', measure);
    viewport?.addEventListener('scroll', measure);
    body?.addEventListener('scroll', measure);
    screen?.addEventListener(FITTED_EVENT, measure);
    return () => {
      window.removeEventListener('resize', measure);
      viewport?.removeEventListener('resize', measure);
      viewport?.removeEventListener('scroll', measure);
      body?.removeEventListener('scroll', measure);
      screen?.removeEventListener(FITTED_EVENT, measure);
    };
  }, []);

  return place;
}
