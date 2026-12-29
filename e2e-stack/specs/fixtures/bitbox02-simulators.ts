/**
 * The BitBox02 firmware simulators of the stack (compose.yml, bitbox02-*; seeded by images/bitbox02-seed): where the
 * relay reaches each one, and what it would have shown on its display. A simulator confirms every prompt by itself.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { SimulatorAddress } from './bitbox02-relay';
import { readScreens, type Screen } from './bitbox02-screens';

/**
 * - `a`: the simulator's published test seed;
 * - `b`, `c`: two more devices of a wallet, each with a seed of its own;
 * - `d`: a foreign device with a seed of its own;
 * - `old`: the published test seed on a firmware below the lowest supported one.
 */
export type SimulatorName = 'a' | 'b' | 'c' | 'd' | 'old';

/** The lowest firmware the wallet supports, the one of `a` to `d`. */
export const SUPPORTED_FIRMWARE = '9.29.0';
/** The firmware of `old`. */
export const UNSUPPORTED_FIRMWARE = '9.27.1';

/** The recovery words of the published test seed: a public test value of the maker, never a wallet with money. */
export const PUBLISHED_TEST_MNEMONIC =
  'boring mistake dish oyster truth pigeon viable emerge sort crash wire portion cannon couple enact box walk height ' +
  'pull today solid off enable tide';

export const simulator = (name: SimulatorName): SimulatorAddress => ({ host: `bitbox02-${name}`, port: 15424 });

const SCREENS_DIR = process.env.E2E_BITBOX02_SCREENS_DIR ?? '/screens';
/** The output counts as complete once nothing was added for this long, as in the maker's own tests. */
const STABLE_MS = 500;

/** The display of one simulator, read from its output from now on. */
export class Display {
  private readonly file: string;
  private from: number;

  constructor(name: SimulatorName, directory = SCREENS_DIR) {
    this.file = path.join(directory, `${name}.log`);
    this.from = fs.statSync(this.file).size;
  }

  /** The screens shown since the last call, or since this display was created. */
  async shown(): Promise<Screen[]> {
    let size = fs.statSync(this.file).size;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, STABLE_MS));
      const now = fs.statSync(this.file).size;
      if (now === size) break;
      size = now;
    }
    const output = fs.readFileSync(this.file).subarray(this.from, size).toString('utf8');
    this.from = size;
    return readScreens(output);
  }
}
