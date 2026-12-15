// The rule of the time of activity (passkey-reload.ts, header): the time exists only together with the reload marker,
// and every path that clears the marker clears the time in the same step (Review 2 on e5172808). The rule holds because
// the marker has exactly one writer (setMarker) and one remover (clearMarker), and clearMarker applies the rule. This
// test reads the source and fails when any other line writes, removes or clears the marker key, or removes the time
// outside clearMarker, so a new path cannot clear the marker alone.
import { readFileSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';

const FILE = join(__dirname, '../components/home/wallet/passkey-reload.ts');
const source = ts.createSourceFile(FILE, readFileSync(FILE, 'utf8'), ts.ScriptTarget.Latest, true);

interface Call {
  method: string;
  args: string[];
  inside: string | undefined;
  line: number;
}

// The name of the function declaration that holds `node`, undefined at the top level.
function enclosingFunction(node: ts.Node): string | undefined {
  for (let at = node.parent; at !== undefined; at = at.parent) {
    if (ts.isFunctionDeclaration(at)) return at.name?.text;
  }
  return undefined;
}

// Every call of the file whose callee is a property access (`window.localStorage.removeItem(...)`) or a plain name.
function calls(): Call[] {
  const found: Call[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const method = ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : ts.isIdentifier(callee)
          ? callee.text
          : '';
      found.push({
        method,
        args: node.arguments.map((arg) => arg.getText(source)),
        inside: enclosingFunction(node),
        line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const all = calls();
const markerKey = (call: Call) =>
  call.args[0] === 'RELOAD_MARKER' || /dfx\.wallet\.reload\.v1/.test(call.args[0] ?? '');
const where = (list: Call[]) =>
  list.map(({ method, inside, line }) => `${method} in ${inside ?? '(top level)'}:${line}`);

describe('passkey-reload.ts: the one writer and the one remover of the reload marker', () => {
  it('names the marker key only in its constant', () => {
    const text = source.getFullText();
    expect(text.match(/'dfx\.wallet\.reload\.v1'/g)).toHaveLength(1);
    expect(text).toMatch(/export const RELOAD_MARKER = 'dfx\.wallet\.reload\.v1';/);
  });

  it('removes the marker key in exactly one place: clearMarker', () => {
    expect(where(all.filter((call) => call.method === 'removeItem' && markerKey(call)))).toEqual([
      expect.stringMatching(/^removeItem in clearMarker:/),
    ]);
  });

  it('writes the marker key in exactly one place: setMarker', () => {
    expect(where(all.filter((call) => call.method === 'setItem' && markerKey(call)))).toEqual([
      expect.stringMatching(/^setItem in setMarker:/),
    ]);
  });

  it('writes and removes nothing else of localStorage but the time of activity, in writeActive', () => {
    const writes = all.filter((call) => ['setItem', 'removeItem', 'clear'].includes(call.method) && !markerKey(call));
    expect(writes.length).toBeGreaterThan(0);
    for (const call of writes) {
      expect(`${call.method}(${call.args[0]}) in ${call.inside}`).toBe(`${call.method}(RELOAD_ACTIVE) in writeActive`);
    }
  });

  it('removes the time of activity only in clearMarker, together with the marker', () => {
    const removals = all.filter((call) => call.method === 'writeActive' && call.args[0] === 'undefined');
    expect(where(removals)).toEqual([expect.stringMatching(/^writeActive in clearMarker:/)]);
  });

  it('has no other way to the marker: no old writer, and the key is not passed on', () => {
    expect(all.filter((call) => call.method === 'writeMarker')).toEqual([]);
    const passedOn = all.filter(
      (call) =>
        call.args.slice(1).some((arg) => /RELOAD_MARKER/.test(arg)) ||
        (markerKey(call) && call.method !== 'getItem' && call.method !== 'setItem' && call.method !== 'removeItem'),
    );
    expect(where(passedOn)).toEqual([]);
  });
});
