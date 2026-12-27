// Switches one switch of a feature file off for the build `off` of build-all.sh. The switch must exist and be on:
// a renamed switch would otherwise give a build that differs from a in nothing, and the switch-off cases would test
// nothing.
import { readFileSync, writeFileSync } from 'node:fs';

const [file, name] = process.argv.slice(2);
if (!file || !name) throw new Error('usage: switch-off.mjs <feature file> <switch>');

const switches = JSON.parse(readFileSync(file, 'utf8'));
if (switches[name] !== true)
  throw new Error(`${file}: the switch ${name} is ${JSON.stringify(switches[name])}, not true`);
switches[name] = false;
writeFileSync(file, `${JSON.stringify(switches, null, 2)}\n`);
