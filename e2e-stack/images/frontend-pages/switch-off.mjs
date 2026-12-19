// Switches one switch of a feature file off for the build `off` of build-all.sh. The switch must exist: a renamed
// switch would otherwise give a build that differs from a in nothing, and the switch-off cases would test nothing.
// A switch set of the run that already holds it off (prd.json while the switch is off there) keeps it off; the update
// cases then follow that position and prove that no worker registers (specs/pwa-update.spec.ts, installLiveBuild).
import { readFileSync, writeFileSync } from 'node:fs';

const [file, name] = process.argv.slice(2);
if (!file || !name) throw new Error('usage: switch-off.mjs <feature file> <switch>');

const switches = JSON.parse(readFileSync(file, 'utf8'));
if (typeof switches[name] !== 'boolean')
  throw new Error(`${file}: the switch ${name} is ${JSON.stringify(switches[name])}, not true or false`);
switches[name] = false;
writeFileSync(file, `${JSON.stringify(switches, null, 2)}\n`);
