// The rule of the time of activity (passkey-reload.ts, header): the time exists only together with the reload marker,
// and every path that clears the marker clears the time in the same step (Review 2 on e5172808). The rule holds because
// web storage is touched only by a few accessor functions, each with its own key and method: the marker has one writer
// (setMarker) and one remover (clearMarker), the time is removed only in clearMarker and written only at the sign-in
// (keepOpenPasskey, and again with its entry in keepTask where another tab took it meanwhile), on activity (noteActivity)
// and where an entry gets its marker and its own time back after a newer sign-in that wrote none (forget), and only
// keepOpenPasskey may clear the marker and leave the time (clearMarker('keep')). This test parses passkey-reload.ts and passkey-opening.ts with the TypeScript compiler and
// fails on: any node whose text is `localStorage` or `sessionStorage` (an identifier, a string literal or a template
// without substitutions) other than the storage of a direct call `….localStorage.method(KEY, …)` in an accessor
// function with its own key and method; any computed access (`[…]`) on `window`, `globalThis` or `self`; a `writeActive`
// that removes the time outside clearMarker or writes it outside keepOpenPasskey, keepTask, noteActivity and forget, or
// any other use of writeActive; a clearMarker('keep') outside keepOpenPasskey, an argument of clearMarker that is no literal choice, or
// any other use of clearMarker or setMarker than a call.
import { readFileSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';

function parse(file: string): ts.SourceFile {
  const path = join(__dirname, '../components/home/wallet', file);
  return ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
}

const reload = parse('passkey-reload.ts');
const opening = parse('passkey-opening.ts');

// The name of the function declaration that holds `node`, '(top level)' outside any.
function enclosingFunction(node: ts.Node): string {
  for (let at = node.parent; at !== undefined; at = at.parent) {
    if (ts.isFunctionDeclaration(at)) return at.name?.text ?? '(anonymous)';
  }
  return '(top level)';
}

function nodes(source: ts.SourceFile, match: (node: ts.Node) => boolean): ts.Node[] {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (match(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

// Every mention of a name: an identifier, or the name of a property access (`window.localStorage`).
function mentions(source: ts.SourceFile, name: string): ts.Node[] {
  return nodes(source, (node) => ts.isIdentifier(node) && node.text === name);
}

// A use of web storage, as `function: method(KEY)` when it is a plain call `….localStorage.method(KEY, …)`, otherwise
// as `function: other use (text)`: an element access, an assignment, a `delete`, an alias or anything else.
function storageUses(source: ts.SourceFile, storage: 'localStorage' | 'sessionStorage'): string[] {
  // A string literal or a template without substitutions with that text (`window['localStorage']`) is never a plain call.
  const literals = nodes(
    source,
    (node) => (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text === storage,
  ).map((node) => `${enclosingFunction(node)}: other use (${node.parent.getText(source)})`);
  return [
    ...literals,
    ...mentions(source, storage).map((node) => {
      const inside = enclosingFunction(node);
      const access = node.parent;
      const call = access?.parent;
      if (
        access !== undefined &&
        ts.isPropertyAccessExpression(access) &&
        access.name === node &&
        call !== undefined &&
        ts.isPropertyAccessExpression(call) &&
        call.expression === access &&
        call.parent !== undefined &&
        ts.isCallExpression(call.parent) &&
        call.parent.expression === call
      ) {
        return `${inside}: ${call.name.text}(${call.parent.arguments[0]?.getText(source) ?? ''})`;
      }
      return `${inside}: other use (${(access ?? node).getText(source)})`;
    }),
  ];
}

// Every computed access (`[…]`) on the objects that hold web storage: `window[…]`, `globalThis[…]`, `self[…]`.
function computedGlobalAccess(source: ts.SourceFile): string[] {
  return nodes(
    source,
    (node) =>
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      ['window', 'globalThis', 'self'].includes(node.expression.text),
  ).map((node) => `${enclosingFunction(node)}: ${node.getText(source)}`);
}

// The calls of `name` with the function each is in; any mention that is not the callee of a call or the declaration.
function callsOf(
  source: ts.SourceFile,
  name: string,
): { calls: { inside: string; args: ts.Expression[] }[]; other: string[] } {
  const calls: { inside: string; args: ts.Expression[] }[] = [];
  const other: string[] = [];
  for (const node of mentions(source, name)) {
    const parent = node.parent;
    if (ts.isFunctionDeclaration(parent) && parent.name === node) continue;
    if (ts.isCallExpression(parent) && parent.expression === node) {
      calls.push({ inside: enclosingFunction(node), args: [...parent.arguments] });
    } else {
      other.push(`${enclosingFunction(node)}: ${parent.getText(source)}`);
    }
  }
  return { calls, other };
}

// An argument that removes: `undefined`, `void …` or `null`.
function removes(arg: ts.Expression | undefined): boolean {
  if (arg === undefined) return true;
  if (ts.isIdentifier(arg) && arg.text === 'undefined') return true;
  if (ts.isVoidExpression(arg)) return true;
  return arg.kind === ts.SyntaxKind.NullKeyword;
}

// The string literals an argument of clearMarker can evaluate to, or undefined when it is anything else.
function literalChoices(arg: ts.Expression): string[] | undefined {
  if (ts.isStringLiteral(arg)) return [arg.text];
  if (ts.isParenthesizedExpression(arg)) return literalChoices(arg.expression);
  if (ts.isConditionalExpression(arg)) {
    const a = literalChoices(arg.whenTrue);
    const b = literalChoices(arg.whenFalse);
    return a && b ? [...a, ...b] : undefined;
  }
  return undefined;
}

describe('passkey-reload.ts: the one writer and the one remover of the reload marker', () => {
  it('names the marker key only in its constant', () => {
    const text = reload.getFullText();
    expect(text.match(/'dfx\.wallet\.reload\.v1'/g)).toHaveLength(1);
    expect(text).toMatch(/export const RELOAD_MARKER = 'dfx\.wallet\.reload\.v1';/);
  });

  it('uses localStorage only in its accessors, each with its own key and method', () => {
    expect(storageUses(reload, 'localStorage').sort()).toEqual(
      [
        'clearMarker: removeItem(RELOAD_MARKER)',
        'markerUnreadable: getItem(RELOAD_MARKER)',
        'readActive: getItem(RELOAD_ACTIVE)',
        'readMarker: getItem(RELOAD_MARKER)',
        'setMarker: setItem(RELOAD_MARKER)',
        'writeActive: removeItem(RELOAD_ACTIVE)',
        'writeActive: setItem(RELOAD_ACTIVE)',
      ].sort(),
    );
    expect(storageUses(reload, 'sessionStorage')).toEqual([]);
  });

  it('leaves the tab mark to passkey-opening.ts, which uses sessionStorage only in its three accessors', () => {
    expect(storageUses(opening, 'localStorage')).toEqual([]);
    expect(storageUses(opening, 'sessionStorage').sort()).toEqual(
      [
        'clearOpenTabMark: removeItem(RELOAD_TAB_MARK)',
        'markOpenTab: setItem(RELOAD_TAB_MARK)',
        'takeTabMark: getItem(RELOAD_TAB_MARK)',
        'takeTabMark: removeItem(RELOAD_TAB_MARK)',
      ].sort(),
    );
  });

  it('reaches no storage by a computed access on window, globalThis or self', () => {
    expect(computedGlobalAccess(reload)).toEqual([]);
    expect(computedGlobalAccess(opening)).toEqual([]);
  });

  it('removes the time of activity only in clearMarker, and writes it only at the sign-in, on activity and when an entry gets its own back', () => {
    const { calls, other } = callsOf(reload, 'writeActive');
    expect(other).toEqual([]);
    const judged = calls.map(({ inside, args }) => `${inside}: ${removes(args[0]) ? 'removes' : 'writes'}`);
    expect(judged.sort()).toEqual(
      [
        'clearMarker: removes',
        'forget: writes',
        'keepOpenPasskey: writes',
        'keepTask: writes',
        'noteActivity: writes',
      ].sort(),
    );
  });

  it('clears the marker and leaves the time only in keepOpenPasskey', () => {
    const { calls, other } = callsOf(reload, 'clearMarker');
    expect(other).toEqual([]);
    expect(calls.length).toBeGreaterThan(0);
    for (const { inside, args } of calls) {
      const choices = args.length === 0 ? ['rule'] : literalChoices(args[0]);
      expect({ inside, choices: choices ?? 'not a literal' }).toEqual({ inside, choices: expect.any(Array) });
      for (const choice of choices ?? []) expect(['rule', 'with', 'keep']).toContain(choice);
      if (choices?.includes('keep')) expect(inside).toBe('keepOpenPasskey');
    }
    expect(calls.filter(({ args }) => args[0] !== undefined && literalChoices(args[0])?.includes('keep'))).toHaveLength(
      1,
    );
  });

  it('has no other writer of the marker: setMarker is only called, never passed on', () => {
    expect(callsOf(reload, 'setMarker').other).toEqual([]);
    expect(mentions(reload, 'writeMarker')).toEqual([]);
  });
});
