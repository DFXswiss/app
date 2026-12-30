import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

// The order of the cascade layers decides whether a Tailwind utility beats the Preflight. The first `@layer` a browser
// sees fixes it, the widget bundle puts src/wallet-design.css before src/index.css, and the CSS minimizer keeps only the
// last of identical `@layer` statements (CONTRIBUTING.md, "Tailwind CSS 4 with the Tailwind 3 rendering").
const src = join(__dirname, '..');
const ORDER = '@layer properties, theme, base, components, utilities;';

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) cssFiles(path, out);
    else if (name.endsWith('.css')) out.push(path);
  }
  return out;
}

function code(path: string): string {
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim();
}

const files = cssFiles(src).map((path) => ({ name: relative(src, path), code: code(path) }));
const byName = (name: string) => {
  const file = files.find((f) => f.name === name);
  if (!file) throw new Error(`${name} not found`);
  return file.code;
};

describe('cascade layers of the app CSS', () => {
  it('starts index.css and wallet-design.css with the layer order', () => {
    expect(byName('index.css').startsWith(ORDER)).toBe(true);
    expect(byName('wallet-design.css').startsWith(ORDER)).toBe(true);
  });

  it('has no other layer order statement, which would remove the one of wallet-design.css', () => {
    const others = files.filter((f) => !['index.css', 'wallet-design.css'].includes(f.name));
    for (const file of others)
      expect({ file: file.name, statements: file.code.match(/@layer[^{;]*;/g) }).toEqual({
        file: file.name,
        statements: null,
      });
  });

  it('keeps the plain CSS of the app in the utilities layer', () => {
    expect(byName('wallet-design.css').slice(ORDER.length).trim().startsWith('@layer utilities {')).toBe(true);
    expect(byName('components/home/wallet-transfer.css').startsWith('@layer utilities {')).toBe(true);
    expect(byName('wallet-design.css').endsWith('}')).toBe(true);
    expect(byName('components/home/wallet-transfer.css').endsWith('}')).toBe(true);
  });
});

// Light mode and the widget must not change: every rule of the dark mode needs the class on html, which the widget's
// shadow root never sees.
describe('dark mode', () => {
  it('scopes every rule to html.dark, in the utilities layer', () => {
    const css = byName('styles/dark-mode.css');
    expect(css.startsWith('@layer utilities {')).toBe(true);
    expect(css.endsWith('}')).toBe(true);

    const rules = css.match(/^ {2}\S.*[{,]$/gm) ?? [];
    expect(rules).not.toHaveLength(0);
    for (const rule of rules) expect(rule).toContain("html.dark:not(:has([data-dfx-theme='light']))");
  });

  // The value the rule of a selector sets: [red, green, blue, alpha].
  const colour = (selector: string): number[] => {
    const css = byName('styles/dark-mode.css').replace(/\\/g, '');
    const [, body] = css.slice(css.indexOf(`    ${selector}`)).match(/\{([^}]*)\}/) ?? [];
    const value = body.match(/color: ([^;!]*)/)?.[1].trim() ?? '';
    if (value.startsWith('rgb')) return (value.match(/[\d.]+/g) ?? []).map(Number);
    const hex = value.length === 4 ? value.replace(/[^#]/g, '$&$&') : value;
    return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).concat(1);
  };
  const luminance = (rgb: number[]): number =>
    rgb
      .slice(0, 3)
      .map((value) => value / 255)
      .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
      .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const over = ([red, green, blue, alpha]: number[], ground: number[]): number[] =>
    [red, green, blue].map((value, index) => alpha * value + (1 - alpha) * ground[index]);
  const contrast = (text: number[], background: number[], ground: number[]): number => {
    const mixed = over(background, ground);
    const [dark, light] = [luminance(over(text, mixed)), luminance(mixed)].sort((a, b) => a - b);
    return (light + 0.05) / (dark + 0.05);
  };

  // WCAG AA for text. The grounds are the page and a card on it.
  it.each([
    ['the info notice of the passkey sign-in', '.text-dfxBlue-800,', '.bg-[#eef2f8]'],
    ['its danger notice', '.text-dfxRedBlue-400', '.bg-[#f7ecef]'],
    ['a signal red on a card', '.text-dfxRedBlue-400', '.bg-white,'],
    ['the payment countdown', "span[style*='color: rgb(30, 41, 59)']", '.bg-white,'],
    ['an option of a button group', ':where(button:enabled).text-dfxBlue-800/40', '.bg-dfxBlue-800/5'],
    ['an option of a header', ':where(button:enabled).text-dfxBlue-500/30', '.bg-white,'],
  ])('keeps %s readable', (_name, text, background) => {
    for (const ground of [
      [7, 36, 64],
      [8, 41, 72],
    ])
      expect(contrast(colour(text), colour(background), ground)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['.text-dfxBlue-800/40', '.text-dfxBlue-500/30'])(
    'shows a disabled %s fainter than an enabled one',
    (name) => {
      expect(colour(name)[3]).toBeLessThan(colour(`:where(button:enabled)${name}`)[3]);
    },
  );

  // The Financial Overview is dark in both themes, so no rule may reach a class of it. SummaryCard has bg-white only
  // without `dark`, which this screen sets (dashboard-theme.test.tsx renders it).
  it('reaches no class of the Financial Overview', () => {
    // A rule for `.bg-white.shadow` needs bg-white, so its other classes alone are not reached.
    const css = byName('styles/dark-mode.css').replace(/\.bg-white\.[\w.-]+/g, '.bg-white');
    const names = new Set(Array.from(css.matchAll(/\.([a-z](?:\\.|[\w-])*)/g), ([, name]) => name.replace(/\\/g, '')));
    expect(names).toContain('bg-dfxBlue-800');
    names.delete('dark'); // the class of html

    const reached = [
      'screens/dashboard-financial-overview.screen.tsx',
      'components/dashboard/age-badge.tsx',
      'components/dashboard/latest-balance-bar-chart.tsx',
      'components/dashboard/lazy-chart.tsx',
      'components/dashboard/summary-card.tsx',
      'components/dashboard/total-balance-long-chart.tsx',
    ].flatMap((name) =>
      (code(join(src, name)).match(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g) ?? [])
        .flatMap((text) => text.slice(1, -1).split(/\s+/))
        .filter((token) => names.has(token)),
    );
    expect(reached).toEqual(['bg-white']);
  });
});

// The class a wallet page's frame takes for the distance of its title bar from the top edge on a phone
// (passkey-desk.test.tsx checks which frames have it): the rule of the bank purchase page, below sm only.
describe('top distance of a wallet page on a phone', () => {
  it('gives passkey-page-top the safe area plus the clamp, below sm only, in one rule', () => {
    const css = byName('components/home/wallet-transfer.css');
    expect(css).toMatch(
      /@media \(max-width: 639px\) \{\s*main\.passkey-page-top \{\s*padding-top: calc\(env\(safe-area-inset-top, 0px\) \+ clamp\(8px, 2\.6dvh, 28px\)\);\s*\}\s*\}/,
    );
    expect(files.filter((f) => f.code.includes('passkey-page-top')).map((f) => f.name)).toEqual([
      'components/home/wallet-transfer.css',
    ]);
    expect(css.match(/passkey-page-top/g)).toHaveLength(1);
  });
});
