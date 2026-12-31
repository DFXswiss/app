import { expect, type Locator, type Page } from '@playwright/test';

/**
 * The outlines of the wallet's surfaces in the glass design, read from the computed styles. A surface is any painted,
 * rounded box: a card, a selection bar and its marker, a round button, a sheet, a field.
 *
 * `darkEdges` names every surface with a visible dark line around it: a border, an outline, a line of its shadow without
 * blur, also of its ::before and ::after. The hairline of the design (0.5px at 18% black, on dark glass 30% white) is no
 * such line, the red border of a refused field and the ring of the focused control are none either.
 */
export async function darkEdges(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const parse = (color: string): [number, number, number, number] => {
      const srgb = /^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/.exec(color);
      if (srgb) return [+srgb[1] * 255, +srgb[2] * 255, +srgb[3] * 255, srgb[4] === undefined ? 1 : +srgb[4]];
      const [red = 0, green = 0, blue = 0, alpha = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
      return [red, green, blue, alpha];
    };
    // How much dark ink a line lays down: its width times its opacity times its darkness. The hairline has 0.09.
    const ink = (width: number, color: string): number => {
      const [red, green, blue, alpha] = parse(color);
      const refused = red > 120 && red > green * 1.5 && red > blue * 1.5;
      return refused ? 0 : width * alpha * (1 - (0.299 * red + 0.587 * green + 0.114 * blue) / 255);
    };
    const visible = 0.2;
    const found: string[] = [];
    const root = document.getElementById('app-root');
    const boxes = Array.from(document.querySelectorAll<HTMLElement>('#app-root *, [role="dialog"], [role="dialog"] *'));
    for (const element of root ? boxes : []) {
      const box = element.getBoundingClientRect();
      if (box.width < 16 || box.height < 16 || element.matches(':focus-visible')) continue;
      if (element.closest('svg, video, canvas, [aria-checked]')) continue;
      for (const part of ['', '::before', '::after']) {
        const style = getComputedStyle(element, part);
        if (part && (style.content === 'none' || style.content === 'normal')) continue;
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        if (Math.min(parseFloat(style.borderTopLeftRadius), parseFloat(style.borderBottomRightRadius)) < 8) continue;
        const lines: [string, number, string][] = [];
        const sides = (['Top', 'Right', 'Bottom', 'Left'] as const).map(
          (side) =>
            [
              'border',
              style[`border${side}Style`] === 'none' ? 0 : parseFloat(style[`border${side}Width`]),
              style[`border${side}Color`],
            ] as [string, number, string],
        );
        // One line under or between rows is a divider, not an edge.
        if (sides.every(([, width]) => width > 0)) lines.push(...sides);
        if (style.outlineStyle !== 'none') lines.push(['outline', parseFloat(style.outlineWidth), style.outlineColor]);
        for (const shadow of style.boxShadow === 'none' ? [] : style.boxShadow.split(/,(?![^(]*\))/)) {
          const color = /(?:rgba?|color)\([^)]*\)/.exec(shadow)?.[0] ?? '';
          const [x = 0, y = 0, blur = 0, spread = 0] = (shadow.replace(color, '').match(/-?[\d.]+px/g) ?? []).map(
            parseFloat,
          );
          // A spread of more than a few px is no line: the scrim around the camera's viewfinder is one.
          if (blur === 0 && x === 0 && y === 0 && spread <= 4) lines.push(['shadow', spread, color]);
        }
        const worst = lines.sort((a, b) => ink(b[1], b[2]) - ink(a[1], a[2]))[0];
        if (!worst || ink(worst[1], worst[2]) <= visible) continue;
        const name = element.getAttribute('data-testid') ?? element.getAttribute('aria-label') ?? '';
        const label = `${element.tagName.toLowerCase()}.${String(element.getAttribute('class') ?? '').slice(0, 60)}`;
        found.push(`${label}${name && `#${name}`}${part}: ${worst[0]} ${worst[1]}px ${worst[2]}`);
      }
    }
    return Array.from(new Set(found));
  });
}

/** An enabled main button has an edge in the system's ButtonText (black in the gate) where colours are forced. */
export async function expectSystemEdge(button: Locator): Promise<void> {
  await expect
    .poll(() => button.evaluate((node) => getComputedStyle(node, '::after').boxShadow))
    .toContain('rgb(0, 0, 0) 0px 0px 0px 1px');
}

/** The outline of the first element of every selector, as `<selector> <width> <style>`; `none` where it has none. */
export async function outlines(page: Page, selectors: string[]): Promise<string[]> {
  return page.evaluate(
    (names) =>
      names.map((selector) => {
        const element = document.querySelector(selector);
        if (!element) return `${selector} missing`;
        const { outlineWidth, outlineStyle } = getComputedStyle(element);
        return `${selector} ${outlineStyle === 'none' ? 'none' : `${outlineWidth} ${outlineStyle}`}`;
      }),
    selectors,
  );
}
