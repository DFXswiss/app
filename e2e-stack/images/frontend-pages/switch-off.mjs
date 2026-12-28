// Switches one switch of a feature file off for the build `off` of build-all.sh. The switch must exist and be on: a
// renamed switch, or one that is off already, would otherwise give a build that differs from a in nothing, and the
// switch-off cases would test nothing. Only prd.json may hold it off already: a run with the set of Production takes the
// positions as they are there, and the build keeps it off.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const [file, name] = process.argv.slice(2);
if (!file || !name) throw new Error('usage: switch-off.mjs <feature file> <switch>');

const switches = JSON.parse(readFileSync(file, 'utf8'));
const offInPrd = switches[name] === false && basename(file) === 'prd.json';
if (switches[name] !== true && !offInPrd)
  throw new Error(`${file}: the switch ${name} is ${JSON.stringify(switches[name])}, not true`);
switches[name] = false;
writeFileSync(file, `${JSON.stringify(switches, null, 2)}\n`);
