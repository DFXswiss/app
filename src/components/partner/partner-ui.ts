// The shared look of the partner onboarding-fee page: one set of controls, so the overview, the manual flow and the
// two dialogs keep the same typography, sizes and focus ring. Colours come from the Tailwind theme only
// (CONTRIBUTING.md, "Colours come from the Tailwind theme").

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-300';

const BUTTON_BASE = `inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;

// The main action of a view: assign, or confirm a removal.
export const PRIMARY_BUTTON = `${BUTTON_BASE} h-10 px-4 bg-dfxRed-100 text-white hover:bg-dfxRed-150`;

// A second choice next to the main action: cancel, or an action by address.
export const SECONDARY_BUTTON = `${BUTTON_BASE} h-10 px-4 border border-dfxGray-500 bg-white text-dfxBlue-800 hover:bg-dfxGray-300`;

// A compact action inside a customer row.
export const ROW_PRIMARY_BUTTON = `${BUTTON_BASE} h-9 px-3 bg-dfxRed-100 text-white hover:bg-dfxRed-150`;
export const ROW_SECONDARY_BUTTON = `${BUTTON_BASE} h-9 px-3 text-dfxBlue-800 hover:bg-dfxGray-300`;
// A square icon action inside a customer row, without the text padding, so its icon keeps its size.
export const ROW_ICON_BUTTON = `${BUTTON_BASE} h-9 w-9 shrink-0 border border-dfxGray-500 text-dfxBlue-800 hover:bg-dfxGray-300`;

// A small icon action next to a value in a row, such as copying a wallet address.
export const ROW_COPY_BUTTON = `${BUTTON_BASE} h-7 w-7 shrink-0 text-dfxGray-800 hover:bg-dfxGray-300 hover:text-dfxBlue-800`;

// A quiet text action: show more, clear the search.
export const LINK_BUTTON = `${BUTTON_BASE} h-9 px-3 border border-dfxGray-500 bg-white text-dfxBlue-800 hover:bg-dfxGray-300`;

// A text field; 16px text keeps a phone from zooming into the field.
export const INPUT = `block h-11 w-full rounded-md border border-dfxGray-500 bg-white px-3 text-base text-dfxBlue-800 placeholder:text-dfxGray-700 aria-[invalid=true]:border-dfxRed-100 ${FOCUS_RING}`;

export const LABEL = 'text-sm font-semibold text-dfxBlue-800';

export const CARD = 'w-full rounded-lg border border-dfxGray-400 bg-white';
