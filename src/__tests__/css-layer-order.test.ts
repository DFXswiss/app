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
