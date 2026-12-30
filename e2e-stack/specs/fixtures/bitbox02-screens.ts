/**
 * The screens a BitBox02 firmware simulator would show, read from its output. The format is the one the maker's own
 * tests read (bitbox02-api-go, api/firmware/simulator_screens_test.go): a block between `<NAME> SCREEN START` and
 * `<NAME> SCREEN END` with its fields in a fixed order, a value going on over further lines. An unknown or malformed
 * block throws, so a screen this reader does not know can never be taken for no screen.
 */

export type ScreenType = 'confirm' | 'address' | 'fee' | 'status' | 'swap';

export interface Screen {
  type: ScreenType;
  /** The fields by their name in the output, for example TITLE and BODY. */
  fields: Record<string, string>;
}

const FORMATS: Record<string, { type: ScreenType; fields: string[] }> = {
  CONFIRM: { type: 'confirm', fields: ['TITLE', 'BODY'] },
  'CONFIRM TRANSACTION ADDRESS': { type: 'address', fields: ['AMOUNT', 'ADDRESS'] },
  'CONFIRM TRANSACTION FEE': { type: 'fee', fields: ['AMOUNT', 'FEE'] },
  STATUS: { type: 'status', fields: ['TITLE'] },
  'CONFIRM SWAP': { type: 'swap', fields: ['TITLE', 'FROM', 'TO'] },
};

const MARKER = /^(.+) SCREEN (START|END)$/;

function readFields(lines: string[], names: string[], name: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let current = -1;
  for (const line of lines) {
    const next = names[current + 1];
    if (next !== undefined && line.startsWith(`${next}: `)) {
      current += 1;
      fields[next] = line.slice(next.length + 2);
    } else if (current < 0) {
      throw new Error(`${name} screen: ${JSON.stringify(line)} stands before its first field`);
    } else {
      fields[names[current]] += `\n${line}`;
    }
  }
  if (current !== names.length - 1) throw new Error(`${name} screen: ${names[current + 1]} is missing`);
  return fields;
}

/** Every complete screen of `output`, in order. A block that has not ended yet at the end of `output` throws. */
export function readScreens(output: string): Screen[] {
  const screens: Screen[] = [];
  let open: { name: string; lines: string[] } | undefined;
  for (const line of output.split('\n')) {
    const marker = MARKER.exec(line);
    if (!marker) {
      open?.lines.push(line);
      continue;
    }
    const [, name, edge] = marker;
    const format = FORMATS[name];
    if (!format) throw new Error(`unknown screen ${JSON.stringify(line)}`);
    if (edge === 'START') {
      if (open) throw new Error(`${name} screen starts inside ${open.name}`);
      open = { name, lines: [] };
    } else {
      if (open?.name !== name) throw new Error(`${name} screen ends without its start`);
      screens.push({ type: format.type, fields: readFields(open.lines, format.fields, name) });
      open = undefined;
    }
  }
  if (open) throw new Error(`${open.name} screen has no end`);
  return screens;
}
