// The wallet's rows, folds and glyphs are built from the shared components (src/components/design) in the class names of
// the wallet. Its look depends on this markup alone, so every element, class and attribute stays what it was before.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { CopyGlyph } from '../components/home/wallet/passkey-glass/copy-glyph';
import { GlassFold } from '../components/home/wallet/passkey-glass/fold';
import {
  CopyIconButton,
  GlassDisclosure,
  GlassIcon,
  GlassRow,
} from '../components/home/wallet/passkey-glass/page-parts';
import { GlassReveal } from '../components/home/wallet/passkey-glass/reveal';

const ROUND = 'fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"';
const SHARP = 'fill="none" stroke="currentColor" stroke-width="1.75"';
const svg = (names: string, path: string, stroke = ROUND) =>
  `<svg viewBox="0 0 24 24" class="${names}" ${stroke} aria-hidden="true"><path d="${path}"></path></svg>`;
const ROW_TEXT = (title: string, sub = '', more = '') =>
  `<span class="passkey-row-tile">${svg('h-6 w-6', 'M1 1')}</span><span class="min-w-0 flex-1">` +
  `<span class="block text-base font-medium [overflow-wrap:anywhere]">${title}</span>${sub}${more}</span>`;
const SUB = '<span class="block text-sm text-dfxGray-800">Sub</span>';

// Both sides parsed, with the generated IDs replaced by their order: equal nodes have the same elements, attributes and
// texts.
function parsed(html: string): HTMLElement {
  const ids: string[] = [];
  const holder = document.createElement('div');
  holder.innerHTML = html;
  for (const element of Array.from(holder.querySelectorAll('[id], [aria-controls]'))) {
    for (const name of ['id', 'aria-controls']) {
      const id = element.getAttribute(name);
      if (id === null) continue;
      if (!ids.includes(id)) ids.push(id);
      element.setAttribute(name, `id-${ids.indexOf(id)}`);
    }
  }
  return holder;
}

function expectMarkup(element: JSX.Element, html: string, act?: () => void): void {
  const { container, unmount } = render(element);
  act?.();
  expect(parsed(container.innerHTML).innerHTML.length).toBeGreaterThan(0);
  expect(parsed(container.innerHTML).isEqualNode(parsed(html))).toBe(true);
  unmount();
}

const inGlass = (content: ReactNode) => (
  <GlassDesignContext.Provider value={{ current: new Set<string>() }}>{content}</GlassDesignContext.Provider>
);

describe.each([
  ['on', inGlass],
  ['off', (content: ReactNode) => <>{content}</>],
])('with the glass design %s', (state, around) => {
  it('keeps the icon and the row', () => {
    expectMarkup(around(<GlassIcon path="M1 1" />), svg('h-6 w-6', 'M1 1'));
    expectMarkup(around(<GlassIcon path="M1 1" className="h-4 w-4" />), svg('h-4 w-4', 'M1 1'));
    expectMarkup(
      around(
        <GlassRow icon="M1 1" title="Title" sub="Sub" end={<b>End</b>}>
          <i>More</i>
        </GlassRow>,
      ),
      `<div class="passkey-row">${ROW_TEXT('Title', SUB, '<i>More</i>')}<b>End</b></div>`,
    );
    expectMarkup(around(<GlassRow icon="M1 1" title="Title" />), `<div class="passkey-row">${ROW_TEXT('Title')}</div>`);
    // A row that opens something has its arrow, and never a control of its own.
    expectMarkup(
      around(<GlassRow icon="M1 1" title="Title" sub="Sub" end={<b>End</b>} onOpen={jest.fn()} />),
      `<button type="button" class="passkey-row">${ROW_TEXT('Title', SUB)}` +
        `${svg('h-[18px] w-[18px] shrink-0', 'M9 6l6 6-6 6')}</button>`,
    );
  });

  it('opens the page of a row', () => {
    const open = jest.fn();
    render(around(<GlassRow icon="M1 1" title="Title" onOpen={open} />));
    fireEvent.click(screen.getByRole('button'));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('keeps the disclosure, closed, open and held open', () => {
    const markup = (open: boolean, sub = '') =>
      `<div class="passkey-disclosure"><button type="button" aria-expanded="${open}" aria-controls="a">` +
      `<span class="min-w-0 flex-1"><span class="block text-base font-semibold">Title</span>${sub}</span>` +
      `${svg('passkey-turn h-5 w-5 shrink-0', 'M6 9l6 6 6-6')}</button>` +
      `<div id="a" ${open ? '' : 'hidden=""'} class="passkey-reveal"><div>${open ? 'Content' : ''}</div></div></div>`;
    expectMarkup(around(<GlassDisclosure title="Title">Content</GlassDisclosure>), markup(false));
    expectMarkup(
      around(
        <GlassDisclosure title="Title" sub="Sub">
          Content
        </GlassDisclosure>,
      ),
      markup(true, SUB),
      () => fireEvent.click(screen.getByRole('button')),
    );
    expectMarkup(
      around(
        <GlassDisclosure open title="Title">
          Content
        </GlassDisclosure>,
      ),
      markup(true),
    );
  });

  it('keeps the panel', () => {
    expectMarkup(
      around(
        <GlassReveal id="panel" open={false} className="own">
          Content
        </GlassReveal>,
      ),
      '<div id="panel" hidden="" class="passkey-reveal"><div class="own">Content</div></div>',
    );
    expectMarkup(
      around(
        <GlassReveal id="panel" open={false} late>
          Content
        </GlassReveal>,
      ),
      '<div id="panel" hidden="" class="passkey-reveal"><div></div></div>',
    );
  });

  it('keeps the line that folds a card', () => {
    const toggle = jest.fn();
    const markup = (expanded: boolean, text: string, names: string) =>
      `<button type="button" data-glass="fold" aria-expanded="${expanded}" aria-controls="list">${text}` +
      `${svg(names, 'M6 9l6 6 6-6', SHARP)}</button>`;
    expectMarkup(
      around(<GlassFold expanded={false} controls="list" onToggle={toggle} />),
      markup(false, 'Show all', 'h-5 w-5'),
      () => fireEvent.click(screen.getByRole('button')),
    );
    expect(toggle).toHaveBeenCalledTimes(1);
    expectMarkup(
      around(<GlassFold expanded controls="list" onToggle={toggle} />),
      markup(true, 'Show less', 'h-5 w-5 rotate-180'),
    );
  });

  it('keeps the copy sign, drawn only in the glass design', () => {
    const sign = state === 'on' ? svg('passkey-copy-icon h-5 w-5', 'M9 9h10v10H9zM5 15V5h10') : '⧉';
    expectMarkup(around(<CopyGlyph />), sign);
    expectMarkup(
      around(<CopyIconButton name="Copy address" onCopy={jest.fn()} />),
      `<button type="button" class="passkey-icon-button" aria-label="Copy address">${sign}</button>`,
    );
    expectMarkup(
      around(<CopyIconButton disabled name="Copy address" onCopy={jest.fn()} />),
      `<button type="button" class="passkey-icon-button" aria-label="Copy address" disabled="">${sign}</button>`,
    );
  });
});

it('tells a changed class apart', () => {
  expect(parsed('<p id="a" class="x"></p>').isEqualNode(parsed('<p class="x" id="b"></p>'))).toBe(true);
  expect(parsed('<p class="x"></p>').isEqualNode(parsed('<p class="x y"></p>'))).toBe(false);
});
