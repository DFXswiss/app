import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

// Every class of the trade kit (wtk-) and of the sale (wsf-) that the wallet's sale uses has a rule in the stylesheets
// the sale loads: the kit's and its own. A class without one shows its text unstyled (a second line of a review row that
// sticks to its value, as when the kit dropped wtk-list-sub).
const SALE = join(__dirname, '../components/home/wallet-sell');
const KIT = join(__dirname, '../components/home/wallet-trade-kit');

function stylesheets(): string {
  return [join(KIT, 'wallet-trade-kit.css'), join(SALE, 'wallet-sell.css')]
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
}

function usedClasses(): string[] {
  const found = new Set<string>();
  for (const name of readdirSync(SALE).filter((file) => file.endsWith('.tsx'))) {
    const source = readFileSync(join(SALE, name), 'utf8');
    for (const match of source.matchAll(/\b(?:wtk|wsf)-[a-z0-9]+(?:-[a-z0-9]+)*/g)) found.add(match[0]);
  }
  return [...found].sort();
}

describe('the styles of the wallet sale', () => {
  it('finds the classes of the sale', () => {
    expect(usedClasses()).toEqual(expect.arrayContaining(['wsf-list-sub', 'wsf-account', 'wtk-list-row']));
  });

  it.each(usedClasses())('has a rule for %s', (name) => {
    expect(stylesheets()).toMatch(new RegExp(`\\.${name}(?![a-z0-9-])`));
  });
});
