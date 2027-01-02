---
version: alpha
name: DFX app
description: Design system of the DFX app. Calm white cards on a light grey ground, black text, one blue main action.
colors:
  light:
    primary: '#1e6ef7'
    primary-strong: '#0b57cf'
    on-primary: '#ffffff'
    accent: '#1e6ef7'
    ink: '#000000'
    secondary: '#566278'
    ground: '#f2f2f7'
    surface: '#ffffff'
    hover: '#e3e3e9'
    pressed: '#dedee4'
    selected: '#e8f0fe'
    control: '#e3e3e9'
    control-pressed: '#d4d4da'
    track: '#dedee4'
    segment: '#ffffff'
    disabled: '#e3e3e9'
    line: '#dcdcdd'
    edge: '#747d8c'
    veil: 'rgba(0, 0, 0, 0.18)'
    danger-ink: '#92334e'
    danger-tint: '#f3e2e7'
    warning-ink: '#855700'
    warning-tint: '#f6e5b3'
    success-ink: '#1c6b40'
    success-tint: '#d3ecdd'
    brand: '#124370'
    brand-strong: '#072440'
    on-brand: '#ffffff'
    chart-1: '#1e6ef7'
    chart-2: '#ae445f'
    chart-3: '#1e8449'
    chart-4: '#8a5a00'
    chart-5: '#7a4fd0'
    chart-6: '#0e7490'
  dark:
    primary: '#1e6ef7'
    primary-strong: '#0b57cf'
    on-primary: '#ffffff'
    accent: '#6ea4ff'
    ink: '#ffffff'
    secondary: '#b8c4d8'
    ground: '#072440'
    surface: '#0a355c'
    hover: '#0f3f6b'
    pressed: '#164a7a'
    selected: '#17508a'
    control: '#164a7a'
    control-pressed: '#1f5a91'
    track: '#041a30'
    segment: '#1f5a91'
    disabled: '#124370'
    line: '#1f5180'
    edge: '#8fa5c2'
    veil: 'rgba(0, 0, 0, 0.55)'
    danger-ink: '#ffb3c0'
    danger-tint: '#55304c'
    warning-ink: '#f5d06b'
    warning-tint: '#423f2f'
    success-ink: '#86e3ad'
    success-tint: '#0f4a45'
    brand: '#16508a'
    brand-strong: '#0a355c'
    on-brand: '#ffffff'
    chart-1: '#6ea4ff'
    chart-2: '#f58ba0'
    chart-3: '#4fc583'
    chart-4: '#e3b341'
    chart-5: '#b79bf5'
    chart-6: '#45c0d8'
  light-contrast:
    primary: '#0b57cf'
    primary-strong: '#083f97'
    accent: '#0b57cf'
    secondary: '#3b4454'
    line: '#000000'
    edge: '#000000'
    danger-ink: '#6e2038'
    warning-ink: '#5c3b00'
    success-ink: '#0f4a2a'
  dark-contrast:
    primary: '#0b57cf'
    primary-strong: '#083f97'
    accent: '#a9c8ff'
    secondary: '#e6edf7'
    line: '#ffffff'
    edge: '#ffffff'
    danger-ink: '#ffd0d8'
    warning-ink: '#ffe7a3'
    success-ink: '#b5f5cf'
typography:
  amount:
    {
      fontFamily: &inter 'Inter Variable, Inter, system-ui, sans-serif',
      fontSize: 36px,
      fontWeight: 700,
      lineHeight: 1.2,
    }
  title: { fontFamily: *inter, fontSize: 20px, fontWeight: 700, lineHeight: 1.3 }
  button: { fontFamily: *inter, fontSize: 17px, fontWeight: 600, lineHeight: 1.3 }
  body: { fontFamily: *inter, fontSize: 16px, fontWeight: 400, lineHeight: 1.5 }
  body-strong: { fontFamily: *inter, fontSize: 16px, fontWeight: 600, lineHeight: 1.5 }
  detail: { fontFamily: *inter, fontSize: 14px, fontWeight: 400, lineHeight: 1.43 }
  label: { fontFamily: *inter, fontSize: 14px, fontWeight: 600, lineHeight: 1.43 }
  caption: { fontFamily: *inter, fontSize: 12px, fontWeight: 400, lineHeight: 1.4 }
  badge: { fontFamily: *inter, fontSize: 12px, fontWeight: 600, lineHeight: 1.4 }
  code: { fontFamily: 'Source Code Pro, ui-monospace, monospace', fontSize: 14px, fontWeight: 400, lineHeight: 1.43 }
rounded:
  check: 6px
  field: 12px
  inner: 16px
  card: 26px
  sheet: 32px
  pill: 999px
spacing:
  hair: 2px
  tight: 4px
  close: 8px
  group: 12px
  gutter: 16px
  page-top-wide: 24px
  section: 28px
  size:
    icon: 20px
    check: 24px
    segment: 36px
    tile: 40px
    switch: 32px
    spinner: 32px
    circle: 80px
    touch: 44px
    control: 52px
    row: 52px
    row-tall: 72px
  column:
    page: 528px
    wide: 1440px
motion:
  state-change: { duration: 90ms, delay: 0ms, timingFunction: linear }
  turn: { duration: 240ms, delay: 0ms, timingFunction: 'cubic-bezier(0.2, 0.72, 0.2, 1)' }
  fold: { duration: 420ms, delay: 0ms, timingFunction: 'cubic-bezier(0.2, 0.72, 0.2, 1)' }
  surface-enter: { duration: 420ms, delay: 0ms, timingFunction: 'cubic-bezier(0.2, 0.72, 0.2, 1)' }
  surface-exit: { duration: 240ms, delay: 0ms, timingFunction: 'cubic-bezier(0.2, 0.72, 0.2, 1)' }
  spin: { duration: 900ms, delay: 0ms, timingFunction: linear }
shadows:
  light:
    raised: '0 2px 6px rgba(7, 36, 64, 0.05)'
    menu: '0 16px 38px rgba(7, 36, 64, 0.16)'
    sheet: '0 10px 40px rgba(7, 36, 64, 0.18)'
  dark:
    raised: '0 2px 6px rgba(0, 0, 0, 0.3)'
    menu: '0 16px 38px rgba(0, 0, 0, 0.45)'
    sheet: '0 10px 40px rgba(0, 0, 0, 0.5)'
forced-colors:
  primary: ButtonFace
  primary-strong: ButtonFace
  on-primary: ButtonText
  accent: Highlight
  ink: CanvasText
  secondary: CanvasText
  ground: Canvas
  surface: Canvas
  hover: Canvas
  pressed: Canvas
  selected: Canvas
  control: ButtonFace
  control-pressed: ButtonFace
  track: Canvas
  segment: Canvas
  disabled: Canvas
  line: CanvasText
  edge: CanvasText
  danger-ink: CanvasText
  danger-tint: Canvas
  warning-ink: CanvasText
  warning-tint: Canvas
  success-ink: CanvasText
  success-tint: Canvas
  brand: Canvas
  brand-strong: Canvas
  on-brand: CanvasText
reduced-motion:
  keeps: [state-change]
contrast-pairs:
  text:
    ink:
      [
        ground,
        surface,
        hover,
        pressed,
        selected,
        control,
        control-pressed,
        track,
        segment,
        danger-tint,
        warning-tint,
        success-tint,
      ]
    secondary: [ground, surface, hover, pressed, selected, disabled]
    on-primary: [primary, primary-strong]
    on-brand: [brand, brand-strong]
    danger-ink: [ground, surface, hover, pressed, selected, danger-tint]
    warning-ink: [ground, surface, hover, pressed, selected, warning-tint]
    success-ink: [ground, surface, hover, pressed, selected, success-tint]
  mark:
    surface: [accent, edge]
    accent: [ground, surface, hover, pressed, selected]
    edge: [ground, surface, hover, pressed, selected]
    chart-1: [surface]
    chart-2: [surface]
    chart-3: [surface]
    chart-4: [surface]
    chart-5: [surface]
    chart-6: [surface]
  fill:
    ground: [surface, hover, pressed, control, control-pressed]
    surface: [hover, pressed, selected, disabled]
    control: [surface, selected]
    control-pressed: [surface, hover, pressed, selected]
    primary: [ground, surface]
    primary-strong: [ground, surface]
    track: [ground, surface]
    segment: [track]
    disabled: [ground, surface]
    danger-tint: [ground, surface]
    warning-tint: [ground, surface]
    success-tint: [ground, surface]
    brand: [ground]
    brand-strong: [ground]
components:
  page:
    backgroundColor: '{colors.light.ground}'
    textColor: '{colors.light.ink}'
    typography: '{typography.body}'
    padding: '{spacing.gutter}'
    width: '{spacing.column.page}'
  page-staff:
    backgroundColor: '{colors.light.ground}'
    textColor: '{colors.light.ink}'
    typography: '{typography.detail}'
    padding: '{spacing.page-top-wide}'
    width: '{spacing.column.wide}'
  page-title:
    backgroundColor: '{colors.light.ground}'
    textColor: '{colors.light.ink}'
    typography: '{typography.title}'
  round-button:
    backgroundColor: '{colors.light.surface}'
    textColor: '{colors.light.ink}'
    rounded: '{rounded.pill}'
    size: '{spacing.size.touch}'
  hero:
    backgroundColor: '{colors.light.brand}'
    textColor: '{colors.light.on-brand}'
    rounded: '{rounded.card}'
    padding: '{spacing.gutter}'
  hero-end: { backgroundColor: '{colors.light.brand-strong}', textColor: '{colors.light.on-brand}' }
  card:
    backgroundColor: '{colors.light.surface}'
    textColor: '{colors.light.ink}'
    rounded: '{rounded.card}'
    padding: '{spacing.gutter}'
  button-primary:
    backgroundColor: '{colors.light.primary}'
    textColor: '{colors.light.on-primary}'
    typography: '{typography.button}'
    rounded: '{rounded.pill}'
    height: '{spacing.size.control}'
  button-primary-active: { backgroundColor: '{colors.light.primary-strong}', textColor: '{colors.light.on-primary}' }
  button-secondary:
    backgroundColor: '{colors.light.control}'
    textColor: '{colors.light.ink}'
    typography: '{typography.button}'
    rounded: '{rounded.pill}'
    height: '{spacing.size.control}'
  button-secondary-active: { backgroundColor: '{colors.light.control-pressed}', textColor: '{colors.light.ink}' }
  button-danger:
    backgroundColor: '{colors.light.danger-tint}'
    textColor: '{colors.light.danger-ink}'
    typography: '{typography.button}'
    rounded: '{rounded.pill}'
    height: '{spacing.size.control}'
  button-disabled: { backgroundColor: '{colors.light.disabled}', textColor: '{colors.light.secondary}' }
  field:
    backgroundColor: '{colors.light.surface}'
    textColor: '{colors.light.ink}'
    typography: '{typography.body}'
    rounded: '{rounded.field}'
    height: '{spacing.size.control}'
  check-box-edge: { backgroundColor: '{colors.light.edge}' }
  field-focus-line: { backgroundColor: '{colors.light.accent}' }
  segmented:
    backgroundColor: '{colors.light.track}'
    textColor: '{colors.light.ink}'
    typography: '{typography.detail}'
    rounded: '{rounded.pill}'
    height: '{spacing.size.segment}'
  segmented-selected:
    backgroundColor: '{colors.light.segment}'
    textColor: '{colors.light.ink}'
    typography: '{typography.label}'
    rounded: '{rounded.pill}'
  row:
    backgroundColor: '{colors.light.surface}'
    textColor: '{colors.light.ink}'
    typography: '{typography.body}'
    height: '{spacing.size.row}'
  row-hover: { backgroundColor: '{colors.light.hover}', textColor: '{colors.light.ink}' }
  row-pressed: { backgroundColor: '{colors.light.pressed}', textColor: '{colors.light.ink}' }
  row-line: { backgroundColor: '{colors.light.line}' }
  notice-error:
    backgroundColor: '{colors.light.danger-tint}'
    textColor: '{colors.light.danger-ink}'
    typography: '{typography.label}'
    rounded: '{rounded.inner}'
    padding: '{spacing.group}'
  notice-warning:
    backgroundColor: '{colors.light.warning-tint}'
    textColor: '{colors.light.warning-ink}'
    typography: '{typography.label}'
    rounded: '{rounded.inner}'
    padding: '{spacing.group}'
  notice-success:
    backgroundColor: '{colors.light.success-tint}'
    textColor: '{colors.light.success-ink}'
    typography: '{typography.label}'
    rounded: '{rounded.inner}'
    padding: '{spacing.group}'
  badge:
    backgroundColor: '{colors.light.ground}'
    textColor: '{colors.light.secondary}'
    typography: '{typography.badge}'
    rounded: '{rounded.pill}'
  sheet:
    backgroundColor: '{colors.light.ground}'
    textColor: '{colors.light.ink}'
    rounded: '{rounded.sheet}'
    width: '{spacing.column.page}'
  sheet-veil: { backgroundColor: '{colors.light.veil}' }
  table-row-selected:
    backgroundColor: '{colors.light.selected}'
    textColor: '{colors.light.ink}'
    typography: '{typography.detail}'
    height: '{spacing.size.touch}'
  chart-series-1: { backgroundColor: '{colors.light.chart-1}' }
  chart-series-2: { backgroundColor: '{colors.light.chart-2}' }
  chart-series-3: { backgroundColor: '{colors.light.chart-3}' }
  chart-series-4: { backgroundColor: '{colors.light.chart-4}' }
  chart-series-5: { backgroundColor: '{colors.light.chart-5}' }
  chart-series-6: { backgroundColor: '{colors.light.chart-6}' }
---

# Design of the DFX app

This file is the source of the app's design. Its front matter holds the values, its text says when to use them. The
look comes from the passkey wallet (`/wallet`). Two kinds of rules go beyond it and are marked **(derived)**: dark
values, which the wallet does not have, and components the wallet does not need, such as dense staff tables.

`node scripts/design/generate.mjs` (`npm run design:tokens`) writes two files from the front matter: the CSS variables
`src/styles/design-tokens.css` and the Tailwind theme values `tailwind.design-tokens.js`. Change a value here, run it,
and commit all three. Never edit the generated files.

`src/index.css` loads the variables and `tailwind.config.js` the theme values, so every page can use them. The shared
components are in `src/components/design`; a page imports them from that folder (`src/components/design`), not from a
file in it. A development build shows all of them in every state: see `e2e/design-components.spec.ts`, whose pictures
are in the handbook.

The blocks without a look which they share with the wallet live in
`src/components/home/wallet/passkey-glass/blocks.tsx`. The shared components import that file and never the other way
round, because wallet files may import only what the wallet's import rule allows
(`src/__tests__/passkey-wallet-api-only.test.ts`). The file holds no wallet logic, and a page never imports it itself.
The design check enforces this, and that a page imports the folder of the shared components and no file in it.

`node scripts/checks/design-rules.mjs` (`npm run design:check`) reads the shared components and every migrated page with
what it imports, and names each value outside the tokens, each class of the old looks and each home-made control. What
is not migrated yet stands in `scripts/checks/design-rules-open.json`. That list only shrinks, and a page is migrated in
one of two ways:

- **Every rendering gets the new look:** change the screen, and take it and the components only it shows off the list.
- **Some renderings keep the old look** (see "Where this design applies"): the old screen stays as it is and on the list.
  The page gets a new screen file, `….screen.tsx`, which the router and the inventory then name. It holds the new look or
  imports it, decides which look applies, and loads the old screen on demand:
  `lazy(() => import('./settings.screen'))`.

A page that is `done` shows nothing else of the list. So its screen may have that one `import()` of one old screen;
every other import of a listed file, by any file of the page, is an error. A component that an old page or the widget
still shows stays on the list, and the migrated page gets its own from the shared ones. For a `pilot` the check only
names what is left.

Each page's state and its turn in the move to this design stand in `docs/page-inventory.csv`.

| Token here                       | CSS variable                                                        | Tailwind class                     |
| -------------------------------- | ------------------------------------------------------------------- | ---------------------------------- |
| `colors.light.ink` (every mode)  | `--ds-color-ink`                                                    | `text-ds-ink`, `bg-ds-ink`         |
| `typography.label`               | `--ds-text-label`, `--ds-leading-*`, `--ds-weight-*`, `--ds-font-*` | `text-ds-label font-ds-label`      |
| `rounded.card`                   | `--ds-radius-card`                                                  | `rounded-ds-card`                  |
| `spacing.gutter`, `spacing.size` | `--ds-space-gutter`, `--ds-space-size-touch`                        | `p-ds-gutter`, `h-ds-size-touch`   |
| `shadows.light.menu`             | `--ds-shadow-menu`                                                  | `shadow-ds-menu`                   |
| `motion.fold`                    | `--ds-duration-fold`, `--ds-ease-fold`                              | `duration-ds-fold`, `ease-ds-fold` |

## Overview

The app moves people's money, so it is calm and plain. White cards lie on a light grey ground, text is black, and the
one blue button is the next step. Nothing decorates.

1. **One main action per page.** A page has at most one primary button, because two blue buttons leave the reader to
   guess. Everything else is a secondary button, a row or a text button.
2. **Content before controls.** Show what the page is about first (amount, state, list), then what can be done.
3. **Review before anything that cannot be undone.** Money and deletions get a page or dialog of their own that repeats
   every value.
4. **Say what happened and what to do next.** No state is shown by colour or an icon alone, and no wait or error is
   silent.
5. **Use what exists.** Take a component from this file. A new look needs a rule here first.

Two kinds of pages exist. **Customer pages** have one narrow column. **Staff pages** (compliance, support, dashboard)
use the width of the screen and a smaller base size, with the same colours, controls and states.

### Where this design applies

Only in the standalone DFX app, and there on the pages that are migrated. `src/components/layout.tsx` already makes that
decision as `usesWalletDesign`; no page or component makes one of its own.

| Rendering                                                                                                           | Look                                            |
| ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Standalone app, page migrated                                                                                       | This file                                       |
| Standalone app, page not migrated yet                                                                               | The shell look, unchanged                       |
| Wallet area (`/wallet` and below)                                                                                   | Its own, by its own switch                      |
| Widget, iframe, `borderless`, `headless=true`, an embedding site that passes a `redirect-uri`, a `mode` without DFX | What it has today                               |
| RealUnit, `/partner/onboarding-fee`, WalletPartner dashboard, `/pl` with `?merchant=`                               | What it has today: a brand or a tool of its own |

- A screen that is shown in several of them keeps its present look in all but the first. `/buy` is one: the widget and
  iframes show it, and so does `/wallet/buy`, where `usesWalletDesign` is true as well. So the condition is
  `usesWalletDesign` **and** not the wallet area. A page asks for it with `useAppDesign()`
  (`src/contexts/wallet-design.context.tsx`).
- **The glass design** (`src/wallet-glass.css`, `.dfx-wallet-glass`) is the source of this file. It stays in the wallet.
  Where the wallet and the app share a component, as the rows and the unfolding row, a block of `blocks.tsx` holds the
  elements and the behaviour, and each side hands it its own class names (`look`). So neither look depends on the other.
  Most of the wallet still has markup of its own beside them.
- **The shell look** (`src/wallet-design.css`, `.dfx-wallet-shell`, `data-dfx-wallet="standalone"`) is what a page has
  until it is migrated. Most of its rules, and those of `src/styles/dark-mode.css`, match exact Tailwind classes such as
  `.text-dfxBlue-800`.
- **A migrated page** is built from tokens and shared components only. It uses none of the classes those two files
  match, and its look does not depend on a rule of them. "Dark mode" in `CONTRIBUTING.md` asks for a rule in
  `dark-mode.css` for every new class of a light surface, dark text or a line. A migrated page brings no such class: it
  uses those of the tokens, whose variables already have their dark value. A page or component that does need a class of
  its own is not migrated, and follows that section.

## Colors

Use a colour by its role, never by its value. A component names one token, and the mode decides the value.

| Role                                      | Use                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `primary`, `primary-strong`, `on-primary` | Fill of the one main action; `primary-strong` for hover and press; its label                       |
| `accent`                                  | Marks without text: line of a focused field, checked box, switch that is on                        |
| `ink`, `secondary`                        | Text and icons; `secondary` for labels, hints and less important values                            |
| `ground`, `surface`                       | Page and sheet; cards, fields, menus and table bodies on it                                        |
| `hover`, `pressed`, `selected`            | States of rows, options and table rows on `surface`                                                |
| `control`, `control-pressed`              | Fill of secondary buttons, at rest and pressed; of round and icon buttons, pointed at and pressed  |
| `track`, `segment`                        | Groove of a segmented choice, and its selected part                                                |
| `disabled`                                | Fill of a control that cannot be used, always with `secondary` text                                |
| `line`, `edge`                            | Hairline between rows (decoration); border a control needs to be seen                              |
| `veil`                                    | Cover of the page behind a sheet                                                                   |
| `danger-ink`, `danger-tint`               | Error text and icon, label of a destructive button; ground of an error notice, fill of that button |
| `warning-ink`, `warning-tint`             | Waiting or needs attention: text and icon; ground                                                  |
| `success-ink`, `success-tint`             | Done: text and icon; ground                                                                        |
| `brand`, `brand-strong`, `on-brand`       | The one hero card with a balance: gradient from top to bottom; its text                            |
| `chart-1` to `chart-6`                    | Chart series, in this order **(derived)**                                                          |

- Body text in a notice is `ink`. Only its heading, or its single line, has the colour of the state.
- Links in text are `ink` and underlined. Blue text is not used: blue means "press here to go on".
- Use the tokens without an opacity modifier (`text-ds-ink/50`) and mix no colour out of one (`color-mix`). A lighter
  text is `secondary`. The property `opacity` only hides and shows: it ends at 0 or 1.
- Logos and coin or flag icons keep their own colours. A QR code is always black on white with a white margin.

**Dark mode (derived).** The class `dark` on `html` selects `colors.dark`, and `data-dfx-theme="light"` on an element
keeps that part light. Every colour has an explicit dark value, so a migrated page needs no remapped class and no
`dark:` variant. The ground is the navy the app already uses. Depth comes from lighter surfaces, not from shadows. The
wallet stays light, and the widget has no dark mode.

**More contrast.** With `prefers-contrast: more` the values of `colors.light-contrast` and `colors.dark-contrast`
replace those of the same name. Every card, field and button then gets a 1px `edge` border.

**Contrast.** `contrast-pairs` lists every permitted pair of text or mark and ground, by its WCAG AA minimum: `text`
4.5, `mark` 3. `fill` lists the fills that lie on each other; WCAG asks nothing of them, but at least 1.1 keeps a state
or a block from vanishing in the colour behind it. The check computes each pair in all four modes. A pair that is not
listed is not used: add it there first. One case is left out on purpose: the tint of a badge in a row that is pointed at,
pressed or selected. It may come close to the fill of the row there, because a badge always has words, and these keep
their 4.5 on the tint.

The look of today fails in these places. A migrated page does not take them over:

| Today                                     | On white  | Instead                                                 |
| ----------------------------------------- | --------- | ------------------------------------------------------- |
| Secondary text `#9aa5b8`                  | about 2.5 | `secondary`                                             |
| Error text `#f5516c`                      | about 3.3 | `danger-ink`                                            |
| Line around a field `#dde5f0`             | about 1.3 | No line; the fill, and a label that is always visible   |
| Focus ring `rgba(30, 110, 247, 0.3)`      | about 1.5 | `ink`, opaque                                           |
| White on `#1e6ef7`                        | 4.5       | Allowed as `on-primary` on `primary`; never any lighter |
| Plus and three-dots buttons of 20 to 22px | –         | 44px area                                               |

## Typography

One typeface, Inter, which the app already loads; the code face only for values that are compared character by
character. Sizes do not change between phone and desktop.

| Level         | Use                                                                             |
| ------------- | ------------------------------------------------------------------------------- |
| `amount`      | The one amount a page is about. Step down to `title` rather than wrap or cut it |
| `title`       | Page title, sheet title, and heading of a main section of a customer page       |
| `button`      | Label of a full-height button                                                   |
| `body`        | Text, field values, row titles                                                  |
| `body-strong` | The value a row or card is about; heading of a notice with more than one line   |
| `detail`      | Second line of a row, hints, table cells, staff pages                           |
| `label`       | Field label, name of a value, heading of a group, table head, small button      |
| `caption`     | Footnote under a card, axis of a chart. Never for something needed to act       |
| `badge`       | Badge                                                                           |
| `code`        | IBAN, address, hash, reference                                                  |

- Weights are 400, 600 and 700 and nothing else. Use weight, not capitals or italics, to stress.
- One `h1` per page. Headings follow the order of the document, whatever their size.
- Numbers in a column use `font-variant-numeric: tabular-nums` and align right.
- Never cut an amount, an IBAN or an error. Long codes wrap in groups of four characters. In a list an address may be
  shortened in the middle (`bcrt1qw5…7kygt080`); the detail page shows it in full.

## Layout

**Customer page.** One column, `column.page` (528px) wide, centred, with a `gutter` (16px) at both sides on a narrow
screen. The header starts 12px from the top, or `page-top-wide` (24px) from 640px on. Left edges of header, headings,
cards and button are the same line.

**Main action.** It is the last element of the page, as wide as the column. On a phone it stays at the bottom edge above
the safe area, 16px from the edge, and the page scrolls behind it; the page keeps enough space below its last card that
nothing ends up hidden. On desktop it follows the same place in the column. A form inside a sheet has it right below the
last field.

**Spacing.** Use the scale, no value between. Sizes come from `spacing.size` in the same way. Only the width of a line
or ring (1 to 3px) and the widths of the screen at which the layout changes have no token.

| Token           | Use                                                                   |
| --------------- | --------------------------------------------------------------------- |
| `hair`, `tight` | Padding of a segmented track; label to its value                      |
| `close`         | Heading to its card; buttons beside each other; icon to text          |
| `group`         | Cards that belong together; header to first card; padding of a notice |
| `gutter`        | Side of a page; padding of a card and of a row                        |
| `section`       | Between sections with a heading of their own                          |

**Sizes.** Everything that can be pressed has an area of at least 44 × 44px (`size.touch`), also where it looks smaller:
enlarge the area, not the look. Areas do not overlap. `size.switch` is the height of a switch, `size.spinner` the
spinner of a whole page, `size.circle` the circle of a success page.

**Staff page (derived).** Up to `column.wide` (1440px), with 24px at the sides from 1024px on and the gutter below it.
The order is: header, tabs if any, filter bar, notices, table. A detail page uses a grid of cards, two columns from
1024px and three from 1440px. Only the table scrolls sideways, never the page. On a phone a staff page works in one
column; the table scrolls within its card.

## Elevation & Depth

Depth is ground, card, sheet: three layers, never a card with a shadow inside a card.

- Cards have no shadow. Their white on the grey ground is enough.
- `raised` is for a round button that lies on the ground.
- `menu` is for what opens over the page: menus, select lists, tooltips.
- `sheet` is for dialogs and sheets, together with `veil`.
- No blur and no glass effect. The glass effect is an option of the wallet and stays there.

## Shapes

| Token   | Use                                                        |
| ------- | ---------------------------------------------------------- |
| `card`  | Cards, groups of rows, menus                               |
| `sheet` | Dialogs and sheets                                         |
| `inner` | Notices, options inside a menu, containers of staff tables |
| `field` | Text fields, selects, icon tiles                           |
| `check` | Check boxes                                                |
| `pill`  | Buttons, segmented choices, switches, badges, filter chips |

The first and last row of a card take its corners, so a pressed row follows them. The card does not clip, because the
menu of a select or a row lies over its edge. Cards, fields and buttons have no border, except with more contrast.

## Motion & Micro-interaction

Motion explains where something came from. Nothing moves for decoration, and nothing loops except a spinner.

| Token           | Use                                            |
| --------------- | ---------------------------------------------- |
| `state-change`  | Colour change on hover, press and selection    |
| `turn`          | Chevron of an unfolding row                    |
| `fold`          | Height of an unfolding row; thumb of a segment |
| `surface-enter` | Sheet coming up from the bottom, with its veil |
| `surface-exit`  | Sheet leaving                                  |
| `spin`          | One turn of a spinner                          |

With `prefers-reduced-motion: reduce` every duration is 0 except `state-change`: surfaces appear at once, and a spinner
stands still, which is why loading always has a text too. Animate `transform` and `opacity`; `fold` may animate the
height. Never delay an action until an animation ends.

## Voice & Content Strategy

Precise, calm and short, in the language the user chose. Every text goes through the translation catalogs.

These rules hold for every new or changed text, and the examples in this file show the target. **Moving a page to this
design keeps its texts as they are:** some have a legal or safety meaning, tests find elements by them, and
three catalogs (de, fr, it) translate them with the English text as the key. They are brought to these rules in a change
of their own.

- **Sentence case** everywhere: "Your bank accounts", not "Your Bank Accounts". No capitals for emphasis, no
  exclamation marks.
- **Titles** name the page in one to three words: "Settings", "Check the payment".
- **Buttons** are verbs that name the result: "Continue to transfer", "Delete account". Not "OK", "Yes" or "Submit".
  While it runs the label stays; the spinner is added.
- **Labels** stand above the value and have no colon.
- **Errors** say what happened, what it means for the money or the data, and what to do: "The payment could not be
  prepared. Nothing was sent. Try again." Never show a raw answer of the API, a code or a stack alone.
- **Field errors** say what is expected: "Digits only, for example 1000.50".
- **Empty lists** say what will appear here and, where possible, how to start: "No tickets yet. As soon as you write to
  us, you will find the conversation here."
- **Loading** names what is loading: "Loading balances…".
- **Numbers** always carry their currency or unit. An estimate says "about" or "≈".
- **Dates** follow the chosen language on customer pages. Staff pages use the Swiss form `31.12.2026`, with the time
  where it matters.

## Components

Each component lists its states. Three hold for all of them and are not repeated:

- **Focus:** with the keyboard (`:focus-visible`) a 2px `ink` ring, 2px outside the element. Where it would
  lie over a neighbour, as with rows in a card, 2px inside. On `hero` and on a `primary` fill the ring lies
  outside, so it is seen on the ground. With more contrast it is 3px.
- **Forced colours:** the browser's system colours replace the tokens (`forced-colors`). Every control then has a 1px
  border. Three values depend on the state and not on a token, so the component sets them itself in
  `@media (forced-colors: active)`: `Highlight` with `HighlightText` for the selected part of a choice and for the focus
  ring on it, and `GrayText` for the text and border of a disabled control.
- **Hover** applies only with a mouse (`@media (hover: hover)`) and never reveals something otherwise unreachable.

### Page frame and header

The header is one line: the way back at the far left as a round button (44px, `surface`, `raised`, arrow icon), then
12px, then the page title.

- **Every page has exactly one way back,** and it is the first element at the very top left. It returns to the page
  before, or to the step before within a flow. Without a page before it, as after a direct link or a reload, it leads to
  the nearest parent page. "Navigation: the way back" in `CONTRIBUTING.md` is binding and names the only exceptions;
  `src/__tests__/navigation-rule.test.ts` enforces it.
- While the standalone app still shows its app bar, the way back of the bar is that one way. The page then shows its
  title alone (`Page` without `onBack`) and no second arrow.
- `ground` fills the whole screen below the app bar, not only the column. The layout sees to that.
- On a sheet, dialog or other overlay the same place holds the close button (cross), before the title.
- There is no second "Close" at the bottom. A button with an effect of its own may stand there: "Done" that completes an
  action, or "Cancel" and "Back" as the second choice of a decision.
- At most one further round button stands at the far right.
- **Hover/pressed:** fill `control` / `control-pressed`, because `hover` and `pressed` belong to what lies on `surface`.
  **Disabled:** does not occur on a page. In an overlay it stays visible but inert while an action must not be left.
- Staff pages put actions of the whole page (export, create) at the right of the header as small buttons.

### Card

White block for one subject: `surface`, radius `card`, padding `gutter`. A heading stands outside above it (`label`, or
`title` for a main section), 8px away. Cards that belong together are 12px apart.

- Amount card: label, then the amount in `amount`, then a detail line. The unit stands at the right, with its icon.
- Hero card: one per page at most, only for a balance, gradient `brand` to `brand-strong`.
- **Hover/pressed:** only when the whole card is one action; then it behaves as a row.
- **Loading:** the card stays, its content is a text or skeleton. **Error:** a notice takes the place of the content.
- Don't put a card into a card. Separate parts with a line, or with a `ground` block of radius `inner`.
- A list that can be added to has one round button with a plus (44px, `raised`) at the right end of its heading line
  (`Section` with `end`). Its accessible name says what it adds. An empty list has the button of its empty state instead.

### Buttons

| Kind      | Look                                    | Use                                                      |
| --------- | --------------------------------------- | -------------------------------------------------------- |
| Primary   | `primary`, `on-primary`, 52px, pill     | The next step. One per page                              |
| Secondary | `control`, `ink`, 52px, pill            | Another way on: "Cancel", "Try again" beside a primary   |
| Danger    | `danger-tint`, `danger-ink`, 52px, pill | The final button of a deletion, only in its confirmation |
| Text      | `label` in `ink`, no fill, 44px area    | Small action within a card: "Change", "Details"          |
| Icon      | 20px icon in `ink`, no fill, 44px area  | Copy, open, remove. Needs an accessible name             |
| Small     | As primary or secondary, `label`, 44px  | Within a card or row, filter bar, staff pages            |

- Full-height buttons are as wide as the column. Two buttons stand below each other, the primary first; two small ones
  stand side by side with the primary at the right.
- **Hover and pressed:** primary `primary-strong`, secondary `control-pressed`; danger and text buttons keep their fill
  and underline the label; an icon button gets a round `control` fill, in a table row that
  opens something `control-pressed`, because the row is filled then too.
- **Disabled:** `disabled` fill, `secondary` label, `disabled` attribute. Never by opacity. Say nearby what is missing;
  when that is not obvious, leave the button active and show the field errors on press.
- **Loading:** keeps its size and colour and its label, shows a 20px spinner in the colour of the label at the left, has
  `aria-busy="true"` and ignores further presses. In a small button the spinner stands 8px before the label, in place of
  an icon or with its room taken evenly from the padding, so the width stays; in a text button it is added in front.
- **Error:** the button returns to rest and a notice above it says what went wrong. When repeating is the next step, the
  primary says "Try again".
- **Success of a small action:** the icon becomes a check for 2 seconds and a live region says "Copied".

### Text field

Label above (`label`, `secondary`, 4px), linked to its field with `htmlFor` and `id`; field 52px high, radius `field`,
16px at the sides, `surface`. The value is `body` in `ink`; the placeholder is `secondary` and only an example, never
the label. On a white card its fill is `ground` instead. The amount of an amount card is a bare field: no fill,
`amount`.

- **Hover:** unchanged. **Focus:** 2px `accent` line at the bottom edge inside the field, as well as the caret, and the
  ring. Browsers treat every focus of a text field as one of the keyboard, so the ring shows after a press too.
- **Disabled:** `disabled` fill, `secondary` value. **Read only:** no field; show a row with a value.
- **Error:** the text in `danger-ink`, `detail`, 4px below the field (in an amount card beside the label), with
  `aria-invalid` and `aria-describedby`. The field keeps its colours. It appears when leaving the field or on submit,
  not while typing, and goes as soon as the value is right.
- **Loading:** a 20px spinner at the right inside the field, with a text for screen readers.
- A hint stands in the same place as the error, in `secondary`. Font size never below 16px, or phones zoom in.
- Amounts use `inputmode="decimal"`, codes `autocomplete="one-time-code"`, and every field its `autocomplete`.
- A text area follows the same rules, at least three lines high. A date field is the browser's own, in this look.

### Select

Looks like a text field with a chevron at the right. Use it for five or more options, and for fewer when an option has a
second line or is too long to stand beside the others; for two to four short ones use a segmented choice. Long lists
(countries, assets) have a search field at the top. It has no clear cross, also not the one of the browser; it is empty
each time the list opens.

- The list is a menu: `surface`, radius `card`, shadow `menu`, 8px padding, 8px below the field and as wide. Options are
  at least 52px high with radius `inner`; the second line is `detail` in `secondary`.
- **Option states:** hover and keyboard position `hover`, pressed `pressed`, selected `hover` with an `ink` check at
  the right.
- **Open:** the chevron is turned; arrow keys move, Enter selects, Escape closes it from everywhere in the control,
  without closing a sheet around it, and returns the focus.
- **Disabled, error, loading:** as the text field. **Empty:** one line "No results".
- An action at the end of the list ("Add bank account") has a plus icon.
- Several choices: the list stays open and every option has a check box.

### Segmented choice

Groove of `track` 36px high with 2px padding; the selected part is `segment` with `label`, the others `detail`. Use it
for two to four short options that apply at once: currency, period, view. All parts are equally wide and the pressing
area is 44px high. The look is one, the markup follows what it does:

| It changes                                                     | Markup                                                                                             |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| A value: currency, period                                      | Radio group                                                                                        |
| The view inside one page, without an address: "Text / QR code" | `tablist`, `tab` with `aria-selected` and `aria-controls`, `tabpanel`, arrow keys between the tabs |
| The page or the address: Buy, Sell, Swap; tabs of a staff page | `nav` with a name, links, `aria-current="page"` on the current one                                 |

- As a setting of a form or page it has its label above, as a text field (`labelled`). Before the first answer no part is
  selected.
- **Pressed:** the choice counts at once, and the thumb slides to it with `fold`; nothing waits for the slide.
- **Hover:** underlined label on an unselected part.
- **Disabled:** whole choice: `disabled` groove, `secondary` labels.
- **Loading/error** belong to what the choice changes, not to the choice.

### Switch and check box

A **switch** turns one setting on or off and acts at once. It is at the right end of a row, `size.control` wide and
`size.switch` high, pill; off: `edge` track, on: `accent` track, `surface` thumb; the whole row is its area.
**Loading:** the thumb moves and the switch is locked. **Error:** it goes back and a notice says so. **Disabled:**
`disabled` track, and the row says why.

A **check box** confirms or selects and acts only with a button. 24px, radius `check`, 1px `edge` border; checked:
`accent` fill with a check in `surface`. **Error:** text below it. **Disabled:** `disabled` fill. Its label is part of
the area.

### List row

Rows of one kind form one card. Row: 16px at the sides, at least 52px high, 72px with two lines; between them a 1px
`line` that starts where the text starts, and none after the last.

- **Navigation row:** icon tile (40px, radius `field`, `ground`, 20px icon), 12px, title (`body`) and second line
  (`detail`, `secondary`), chevron at the right. The whole row is one link or button.
- **Value row:** name at the left (`label`, `secondary`), value at the right (`body-strong`, or `code`), then a copy
  button if it is to be used elsewhere. Its accessible name says what it copies ("Copy IBAN"), and a live region says
  "Copied". The value wraps under the name when both do not fit.
- **Entry row** (transaction): icon tile, title, details, state in its colour with a word; amount at the right.
- The one value the user must not miss gets a `ground` block with radius `inner` behind its row. At most one per card.
- **Hover:** `hover`. **Pressed:** `pressed`. The icon tile and a highlighted block keep `ground`, which both states
  differ from. **Selected:** check at the right. **Disabled:** title in `secondary`, no chevron,
  and the second line says why. Rows without an action have no hover.
- **Loading:** see Loading. **Error:** a notice in the card in place of the rows.

### Overflow menu (derived)

Three-dots icon button at the right end of a row, for two or more small actions on that row. One action alone is an icon
button of its own. The button's name says whose menu it is ("Actions for CH93 …"), with `aria-haspopup="menu"` and
`aria-expanded`.

- It opens the menu of Select, aligned right, each action an icon and a verb; the destructive one is last, in
  `danger-ink`, and leads to its confirmation.
- Arrow keys move, Enter chooses, Escape or a press outside closes and returns the focus to the button.
- **Hover/pressed:** options as in Select. **Disabled:** leave the action out. **Loading:** the menu closes and the row
  shows the spinner in place of the button. **Error:** a notice in the card, below the row.

### Unfolding row

Row with a chevron that points down and turns when open. Use it for details most people do not need ("Details",
"Display") and not for anything required. It is a button with `aria-expanded`; the content follows in the same card
below a `line`.

- Opens with `fold`. Opening one does not close another. A page opens with all of them closed, unless a link leads to
  one.
- **Hover/pressed/disabled:** as the row; disabled it has no chevron. **Loading:** open with a loading line. **Error:** open with a notice.
- **Fold line:** a list or text too long for its card ends with a centred text button "Show all", which becomes "Show
  less". Use it when the first lines are enough for most people.

### Notice

Message that stays on the page, at the place it is about: 12px padding, radius `inner`, 20px icon at the left.

| Kind    | Ground         | Heading and icon | Use                                             |
| ------- | -------------- | ---------------- | ----------------------------------------------- |
| Info    | `surface`      | `ink`            | Something to know before acting                 |
| Warning | `warning-tint` | `warning-ink`    | Waits for somebody, or needs attention          |
| Error   | `danger-tint`  | `danger-ink`     | It failed. `role="alert"` when it appears       |
| Success | `success-tint` | `success-ink`    | It is done, and the page stays. `role="status"` |

One line is `label` in the colour of the state. With more text the first line is `body-strong` in that colour and the
rest `detail` in `ink`. An action in it is a text button below the text. Info on a white card uses `ground`. No toasts:
what matters must not disappear.

### Badge

One or two words for a state: `badge`, pill, 24px high, 8px at the sides. A badge cannot be pressed and always has
words.

- **Warning, danger, success:** the tint and ink of the state, wherever it lies.
- **Neutral on `surface`, also while its row is `hover` or `pressed`:** `ground` with `secondary`.
- **Neutral on `ground`** (as in the header of a staff page) **or on a `selected` row:** `control` with `ink`.

### Dialog and sheet

For one short task or a confirmation that belongs to the page. What takes several steps is a page.

| It is                                            | Build it as                                                           |
| ------------------------------------------------ | --------------------------------------------------------------------- |
| A question or a short form over the page         | The shared `Sheet`, which opens the variant `dialog` of `Modal`       |
| A list or form that takes the whole page's place | A page with an address; `Modal`'s `fullscreen` still has the old look |
| A list of options or actions at a control        | A menu (Select, Overflow menu), no dialog                             |

Never by hand: `src/__tests__/overlay-contract.test.ts` refuses a layer, a portal or `aria-modal` outside `Modal`.
"Overlays" in `CONTRIBUTING.md` is binding, with its screenshot of the open overlay on both widths.

- **What `Modal` (`src/components/modal.tsx`) does for everybody:** an opaque surface, the close button at the top left
  before the title, and closing by Escape. The variant `dialog` also closes by a press beside the surface.
  `closable={false}` turns all of these ways off.
- **What only the shared `Sheet` adds** (`src/components/design`): the focus starts on the close button, or in a field
  with `autoFocus`; the Tab key stays inside; on closing, the focus returns to where it was. While nothing in the sheet
  can be used, its content has the focus. And the look below, which `design.css` sets over that of `dialog`, whose class
  names are of the old look. `Modal` itself has neither, and a migrated page does not use it.
- **Look:** on a phone from the bottom, 8px from the edges. From 640px on centred, `column.page` wide. Ground `ground`,
  radius `sheet`, shadow `sheet`, page behind under `veil`. The height follows the content and ends 24px below the top
  edge of the screen; then the content scrolls and the header stays. It comes with `surface-enter` and goes at once:
  `surface-exit` is not shown yet.
- **Confirmation of a deletion:** title as a question ("Delete the address?"), what is lost, the danger button, then
  "Cancel". The focus starts on the close button.
- **Loading:** the button shows it, and while money or data is on its way the sheet cannot be closed
  (`busy`, which hands `Modal` its `closable={false}`). **Error:** the sheet stays open with a notice above the button.
- One sheet at a time, never a sheet over a sheet.

### Loading

- **First load of a part:** its card with one line "Loading …" in `secondary`, so the page does not jump.
- **Whole page:** a spinner of `size.spinner` in `secondary`, centred, with a text. Only when nothing of the page is
  known yet.
- **Reload:** old content stays visible and readable; the control that started it shows the spinner.
- **Skeletons** only where the number of lines is known: bars in `track`, radius `check`, without shimmer.
- Show a spinner only after 300ms, and say after 10 seconds that it takes longer than usual. Loading text stands in a
  `role="status"` region.

### Empty state

The card of the list with one `body` sentence in `secondary`, aligned left, and a secondary button if the list can be
filled here. No picture. After a filter it says so and offers "Reset filters". Empty and failed are never the same text.

### Table (derived)

For staff pages, when columns are compared. On customer pages use rows.

- One shared component, no copied class string. Real elements: `table` with a name, `thead`, `tbody`, `th` with `scope`.
- Container `surface`, radius `inner`, scrolls sideways itself: `overflow-x: auto`, `role="region"`, `tabindex="0"`, so
  the keyboard can scroll it, and a name that differs from the table's ("Tickets, scrollable area").
- Head: `label` in `secondary` on `surface`, 44px, a `line` below. It sticks only where the container has a limited
  height and scrolls itself; otherwise it scrolls with the page. Cells: `detail`, 44px high, 12px at the sides. No zebra
  stripes and no vertical lines; a `line` between rows.
- Numbers, amounts and IDs align right with tabular digits; text and dates left. The unit is in the head. An empty value
  is "–".
- Cells do not wrap, except names and comments, which take at most two lines and have the full text in the detail page.
- Order of columns: what identifies the row, its state, date, amount, the rest. Every value is plain text, also a type,
  a country or yes and no. A badge is only for a real status of the row, one that tells whether somebody has to act.
  Moving a page to this design adds no emphasis it did not have, and keeps the names of its columns and its values as
  they are (see Voice & Content Strategy).
- **Sorting:** the head is a button with an arrow, and `aria-sort` names the order.
- **Hover:** `hover`, only if the row opens something. **Pressed:** `pressed`. **Selected:** `selected` and a checked
  box. **Focus:** ring inside. The row opens by a link in its first cell, so the keyboard and a new tab work; a press
  elsewhere in the row does the same.
- **Loading:** first time: head and one line "Loading …" over all columns; reload: rows stay, `aria-busy="true"`.
  **Empty:** one line over all columns. **Error:** a notice inside the container, between head and rows, with "Try
  again"; old rows stay with their time. The container never disappears in any of them.
- **Row action:** at most two icon buttons at the right end. More go to the detail page.

### Filters (derived)

A bar above the table on `surface`, radius `inner`, 16px padding, 12px gaps, wrapping. Fields are 44px high with a label
above and a `ground` fill, as on any white card. At the end "Search" (small primary) and "Reset filters" (text
button); at the right the number of results.

- "Search" is the main action of a list page. Filters that only hide loaded rows act at once and need no button.
- Values that are set stay visible, also after a reload: keep them in the address, but never personal data.
- **Loading:** "Search" shows it, fields stay usable. **Error:** a wrong range is a field error below its field.
- On a phone the bar folds into one unfolding row "Filters" with the number that is set.

### Tabs (derived)

To switch between parts of one subject on a staff page, each with an address of its own. So they are always links with
`aria-current="page"`, never a `tablist`: a part survives a reload and opens in a new tab. Up to four short names look
like a segmented choice; more are a line of text tabs, 44px high, `detail`, the current one `label` with a 2px `ink`
line below; the line scrolls sideways if needed. **Hover:** underlined. **Disabled:** leave it out instead.
**Loading/error:** in the part below. Customer pages use them only to switch Buy, Sell and Swap, in the look of the
segmented choice.

### Pagination (derived)

Below the table at the right: "1–50 of 1,234", then small secondary buttons "Previous" and "Next". The page is part of
the address, and changing it moves the focus to the table. **Disabled:** at the first and last page. **Loading:** the
pressed button shows it and the rows stay. Customer lists use one secondary button "Show more" and never load by
scrolling alone.

### Charts (derived)

- Show one statement per chart, and the current value as text above it. Card as any other; `caption` in `secondary` for
  axes, `line` for the grid, horizontal only.
- A single series is `chart-1`, in the hero card `on-brand`. More take `chart-1` to `chart-6` in order; beyond six,
  group the rest as "Other". The same thing keeps its colour on all charts of a page.
- Name a series at its line or in a legend above, and differ by dash or marker too, not by colour alone.
- Lines 2px, no dots, no shadow, no 3D. Bars start at zero. Do not cut an axis without saying so.
- **Hover/focus:** one vertical line and a tooltip (menu look) with date and values. **Loading:** the card keeps its
  height. **Empty/error:** text in place of the chart.
- Every chart has a short text alternative, and the numbers as a table or an export.

### Patterns

**Form.** One column, one question per line, in the order of thought; required is the normal case and only "(optional)"
is marked. Groups get a heading. Errors stand at their fields; after submit the focus goes to the first one. Entered
values survive an error, a step back and a reload of the session.

**Settings.** Groups of rows under `label` headings.

- **Saved by itself:** a setting that applies at once says "Saved" beside it for 2 seconds, `detail` in `success-ink`
  with a check, in a `role="status"` region that is there before the text comes. Never in the colour of an error. If
  saving fails, the value goes back and a field error stays until the next try. `Setting` puts the word at the right of
  the label line; `Saved` is the word alone, for example beside the heading of a switch.
- **Danger zone:** what is destructive is the last group, closed, in an unfolding row with a neutral heading. Inside,
  each action is a row with a word on what is lost; it opens the confirmation with the danger button. Embedded in
  another page, these actions are not offered, as today: a link opens the settings in a tab of their own.

**Quote.** While a quote loads, the old one stays and is marked as not current. If it fails, one notice stands in its
place with one action: the step that solves it ("Verify your identity", "Change the amount"), or "Try again". While
there is no valid quote, the main action is off.

**Review before submit.** A page "Check the …": amount card, receiver in `code` in full, one card with all fees and the
total, then what happens when pressing, then a primary that names the act ("Confirm and send"). A value that is
not final says so ("≈", and when it is set); if a final one changes, say so and ask again. Going back keeps the entries.

**Payment information.** Amount on top, segmented choice "Text / QR code", an info notice with the one thing to do,
value rows with copy buttons, the reference in the highlighted row, then the primary "I have transferred".

**Success.** Centred: circle of `size.circle` in `success-tint` with a `success-ink` check, what happened in
`body-strong`, the amount, then a card with the details, primary "Done". No confetti and no automatic forwarding.

**Error of a whole page.** Header with the way back, error notice, secondary "Try again". If repeating cannot help, a
way to support.

**List.** Heading, rows by day or state, newest first, "Show more". **Detail.** Amount card, state with its next step,
value rows, then actions; the destructive one last.

**Staff list.** Header with export, filter bar, table, pagination. **Staff detail.** Header with the name and a state
badge, tabs, cards with value rows, history as a table.

### Accessibility

- WCAG 2.2 AA is the floor. `contrast-pairs` covers colours; the rest is checked by using the page with the keyboard, at
  200% zoom and at 320px width.
- Real elements first: `button`, `a`, `input`, `table`, `dialog`. Everything works with the keyboard in the order it is
  seen.
- Every icon is either hidden from screen readers or has a name. Every field has a `label`.
- State is always a word as well: "Failed", not a red arrow.
- Changes that appear without a press are announced once, politely; errors at once.

## Do's and Don'ts

- **Do** use one primary: "Save" in blue, "Cancel" as secondary. **Don't** make "Save" and "Save and close" both blue.
- **Do** write `bg-ds-surface`. **Don't** write `bg-white`, `bg-[#fff]` or `dark:bg-…` beside a token.
- **Do** disable with `disabled` and `secondary`. **Don't** use `opacity-50`; the text becomes unreadable.
- **Do** write "Payment failed" with its icon in `danger-ink`. **Don't** colour the amount red and leave it at that.
- **Do** put the error at its field. **Don't** collect errors at the top of the form or in a toast.
- **Do** use rows with a name and a value. **Don't** put a table on a customer page.
- **Do** keep old rows while a table reloads. **Don't** replace them with a spinner.
- **Do** put "Close" at the top left of a sheet. **Don't** add a second one at the bottom.
- **Do** take `gutter` and `group`. **Don't** use 10px, 15px or 18px because it looks better here.
- **Do** confirm a deletion in a dialog that names what is lost. **Don't** place a red button openly on a page.
- **Don't** add a border, a shadow or a gradient to a card, a second typeface, or an icon without a meaning. The one
  exception is the gradient of the hero card.
- **Don't** copy classes from `src/wallet-glass.css` (`.passkey-*`, `--glass-*`) into other pages; use the tokens.
