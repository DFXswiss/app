// The gallery of the shared components (handbook page, e2e/design-components.spec.ts) and how it starts.
jest.mock('copy-to-clipboard', () => () => true);

import { act, fireEvent, screen, within } from '@testing-library/react';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import * as design from '../components/design';
import { showDesignGallery } from '../util/design-gallery';

const DIR = join(__dirname, '../components/design');

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  act(() => showDesignGallery());
});

it('shows every component of the folder', () => {
  const gallery = readFileSync(join(DIR, 'gallery.tsx'), 'utf8');
  const components = Object.keys(design).filter((name) => /^[A-Z][a-z]/.test(name));
  // An icon and a spinner only appear within the others.
  const missing = components.filter((name) => !gallery.includes(`<${name}`) && !['Icon', 'Spinner'].includes(name));
  expect(missing).toEqual([]);
  expect(components.length).toBeGreaterThan(30);
});

it('has its choices, lists and menus work', () => {
  const part = (name: string) => within(screen.getByTestId(`design-${name}`));
  fireEvent.click(part('segmented').getByRole('tab', { name: 'QR code' }));
  expect(screen.getByText('The payment as a QR code')).toBeVisible();
  fireEvent.click(part('unfolding').getAllByRole('button', { name: 'Show all' })[0]);
  expect(screen.getByText('Ethereum')).toBeVisible();
  fireEvent.click(part('table').getAllByRole('button', { name: 'Delete ticket 1042' })[0]);
  expect(part('table').getAllByRole('link', { name: '1042' })[0]).toHaveAttribute('href', '/ticket/1042');
});

it('has what the handbook forces: a table row with its icon button, and a fold line, in each state', () => {
  const forced = Array.from(document.querySelectorAll('[data-force]'));
  const withPart = (selector: string) => forced.filter((state) => state.querySelector(selector));
  expect(withPart('tr.ds-table-row-opens .ds-icon-button')).toHaveLength(3);
  expect(withPart('.ds-fold-line')).toHaveLength(3);
  expect(document.querySelector('tr[data-selected] .ds-badge-neutral')).toHaveTextContent('Paused');
  // A page shorter than the screen of a phone, one in a form and a longer one, each with its main action.
  expect(document.querySelectorAll('.ds-gallery-phone .ds-page-action')).toHaveLength(3);
});

it('opens the sheet at rest and while it runs', () => {
  fireEvent.click(screen.getByRole('button', { name: 'Delete the address' }));
  const sheet = () => within(screen.getByRole('dialog', { name: 'Delete the address?' }));
  expect(sheet().getByRole('alert')).toBeInTheDocument();
  fireEvent.click(sheet().getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Delete the address, while it runs' }));
  expect(sheet().getByRole('button', { name: 'Close' })).toBeDisabled();
});

describe('the styles of the components', () => {
  const code = (name: string) => readFileSync(join(DIR, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const styles = readdirSync(DIR).filter((name) => name.endsWith('.css'));

  it.each(styles)('%s stands in the components layer, on tokens and classes of its own', (name) => {
    const css = code(name).trim();
    expect(css.startsWith('@layer components {')).toBe(true);
    const classes = Array.from(css.matchAll(/\.(-?[a-z][\w-]*)/gi), ([, found]) => found);
    const foreign = classes.filter((found) => !found.startsWith('ds-'));
    // The dark class of html.
    expect([...new Set(foreign)]).toEqual(name === 'design.css' ? ['dark'] : []);
    const values = Array.from(css.matchAll(/var\((--[\w-]+)/g), ([, found]) => found);
    expect(values.filter((found) => !found.startsWith('--ds-'))).toEqual([]);
  });

  it('fills an option where the keyboard is, and never because it is chosen', () => {
    const rules = Array.from(code('design.css').matchAll(/([^{};]+)\{/g), ([, selector]) => selector);
    const options = rules.filter((selector) => selector.includes('.ds-option'));
    expect(options.filter((selector) => selector.includes('[data-active]')).length).toBeGreaterThan(0);
    expect(options.filter((selector) => /\.ds-option[^,]*aria-selected/.test(selector))).toEqual([]);
  });

  it('uses only tokens that exist', () => {
    const tokens = readFileSync(join(DIR, '../../styles/design-tokens.css'), 'utf8');
    const own = ['--ds-segments', '--ds-segment'];
    const used = styles.flatMap((name) => Array.from(code(name).matchAll(/var\((--ds-[\w-]+)/g), ([, found]) => found));
    expect(used.length).toBeGreaterThan(100);
    expect(used.filter((found) => !own.includes(found) && !tokens.includes(`  ${found}:`))).toEqual([]);
  });

  it('has a rule for every class a component names', () => {
    const css = styles.map(code).join('\n');
    const files = readdirSync(DIR).filter((name) => name.endsWith('.tsx'));
    // Names without a rule of their own: the parts of a class put together, and a class only another rule names.
    const named = files.flatMap((name) =>
      Array.from(code(name).matchAll(/['"` ](ds-[a-z-]+[a-z])(?=['"` ])/g), ([, found]) => found),
    );
    expect(named.length).toBeGreaterThan(50);
    expect([...new Set(named)].filter((found) => !css.includes(`.${found}`)).sort()).toEqual([]);
  });
});

describe('the tokens in the app', () => {
  it('are loaded by src/index.css and added to the Tailwind theme, beside the shadow of the app', () => {
    const css = readFileSync(join(DIR, '../../index.css'), 'utf8');
    expect(css).toContain("@import './styles/design-tokens.css';");
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { theme } = require('../../tailwind.config');
    expect(theme.extend.colors['ds-ink']).toBe('var(--ds-color-ink)');
    expect(theme.extend.boxShadow).toMatchObject({ dfx: expect.any(String), 'ds-menu': 'var(--ds-shadow-menu)' });
    expect(Object.keys(theme.colors).filter((name) => name.startsWith('ds-'))).toEqual([]);
  });
});
