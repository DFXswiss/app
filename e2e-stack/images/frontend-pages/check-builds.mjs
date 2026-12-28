// Checks that the builds a and b of build-all.sh differ as a deploy of the change in next-deploy.mjs does: another main
// script, another worker, and a buy chunk of b that a does not have and that carries the change. Fails the image build
// otherwise.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [a, b] = process.argv.slice(2);
if (!a || !b) throw new Error('usage: check-builds.mjs <build a> <build b>');

const scripts = (dir) => readdirSync(join(dir, 'static/js')).filter((name) => name.endsWith('.js'));
const main = (dir) => {
  const found = scripts(dir).filter((name) => /^main\.[0-9a-f]{8}\.js$/.test(name));
  if (found.length !== 1) throw new Error(`${dir}: expected one main script, found ${found.join(', ') || 'none'}`);
  return found[0];
};
const marked = (dir, name) => readFileSync(join(dir, 'static/js', name), 'utf8').includes('e2eBuyScreen');

if (main(a) === main(b)) throw new Error(`a and b have the same main script ${main(a)}`);
if (readFileSync(join(a, 'service-worker.js'), 'utf8') === readFileSync(join(b, 'service-worker.js'), 'utf8')) {
  throw new Error('a and b have the same service-worker.js');
}
const onlyA = scripts(a).filter((name) => !scripts(b).includes(name) && name !== main(a));
const onlyB = scripts(b).filter((name) => !scripts(a).includes(name) && name !== main(b));
const buyB = onlyB.filter((name) => marked(b, name));
if (buyB.length !== 1) throw new Error(`b: expected one new chunk with the change, found ${buyB.join(', ') || 'none'}`);
if (onlyA.length === 0) throw new Error('a has no split chunk that b no longer has');
if (scripts(a).some((name) => marked(a, name))) throw new Error('a already carries the change of b');
console.log(`a: ${main(a)}, chunks b no longer has: ${onlyA.join(', ')}`);
console.log(`b: ${main(b)}, buy chunk with the change: ${buyB[0]}`);
