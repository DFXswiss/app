import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

// The navigation rule (CONTRIBUTING.md, "Navigation: the way back"): every page, sheet, dialog and overlay has one way
// back at its top left, and no button at its bottom that only closes. This test reads src/ and fails
//   1. on a visible "Close" button (a button whose label or text is the translation key 'Close') outside the files
//      listed below with the reason why their Close does something the way back does not;
//   2. on a screen that switches the way back of the app header off (`backButton` anything but `true`, or `noHeader`),
//      outside the files listed below with the reason;
//   3. when one of the shared controls (app header, Modal, the passkey sheet, the passkey sign-in frame) no longer puts
//      its way back first, at the top left;
//   4. on a screen that clears its URL parameters by a push (`set…Params(new URLSearchParams())` without
//      `{ replace: true }`): the pushed copy of the page would make its way back lead to the page itself.
// The way back of every route itself is tested in app-routes.test.tsx ("the way back of every route").

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === '__mocks__' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = sourceFiles(SRC).map((path) => ({
  path: relative(SRC, path).split('\\').join('/'),
  text: readFileSync(path, 'utf8'),
}));

function source(path: string): string {
  const file = files.find((f) => f.path === path);
  if (!file) throw new Error(`${path} not found`);
  return file.text;
}

// A bottom Close that does something of its own, with the reason. Every other visible Close is refused.
const CLOSE_EXCEPTIONS: Record<string, string> = {
  'screens/buy-info.screen.tsx':
    'Shown only in a frame, a widget or with a redirect of a partner: it hands the customer back to the partner app (closeServices CANCEL), which the way back of the app cannot.',
  'screens/sell-info.screen.tsx':
    'Shown only in a frame, a widget or with a redirect of a partner: it hands the customer back to the partner app (closeServices CANCEL), which the way back of the app cannot.',
  'components/buy/buy-done.tsx':
    'Completes the purchase: opens the account page, as the button of the embedded page does; a "Done" of a finished action.',
  'components/payment/buy-completion.tsx':
    'Completes the purchase: sends the result to the partner app or opens the account page; a "Done" of a finished action.',
  'components/payment/sell-completion.tsx':
    'Completes the sale: sends the result to the partner app or opens the account page; a "Done" of a finished action.',
  'components/payment/swap-completion.tsx':
    'Completes the swap: sends the result to the partner app or opens the account page; a "Done" of a finished action.',
  'components/payment/safe-completion.tsx':
    'Completes the deposit or withdrawal of the Safe: sends the result to the partner app or opens the account page.',
  'components/home/wallet/passkey-cancel-payment.tsx':
    'Folds the Cancel payment panel inside the transaction page after a failure; the way back at the top left leaves the page.',
  'components/home/wallet/passkey-imports-sheet.tsx':
    'Gives up a refused payment that is or may be out and empties the form for a new one; the ways back at the top left keep that payment, and it is shown again when the wallet is opened.',
};

// A screen whose header has no way back, with the reason. Every other `backButton` that is not `true`, and every
// `noHeader`, is refused.
const HEADER_EXCEPTIONS: Record<string, string> = {
  'screens/home.screen.tsx':
    'The start page / has nothing before it; every other route of this screen keeps its way back (backButton is true off /), and the wallet pages it opens (noHeader) bring their own.',
  'screens/hardware-wallet.screen.tsx':
    'A passkey wallet page: the wallet shows no app header, its page bar (passkey-wallet-page.tsx) has the way back at the top left.',
  'screens/payment-link.screen.tsx':
    'The end point of a merchant QR code: no page of this app comes before it, and the payer returns with the wallet or browser that opened the link.',
  'screens/payment-link-assign.screen.tsx':
    'Part of the merchant QR code flow (/pl): no page of this app comes before it.',
  'screens/payment-link-pos.screen.tsx':
    "The merchant's point-of-sale terminal: a way back would lead the customer at the counter out of the terminal.",
  'screens/payment-link-result.screen.tsx':
    'The result of a merchant QR code payment (/pl): no page of this app comes before it.',
};

// A visible Close: `label={…'Close'…}` (not aria-label), `cancelLabel={…'Close'…}`, or the text of an element.
const CLOSE_PATTERNS: RegExp[] = [
  /(?<![-\w])(?:label|cancelLabel)=\{\s*(?:t|translate)\(\s*(?:'[^']*',\s*)?'Close'\s*\)\s*\}/g,
  />\s*\{\s*(?:t|translate)\(\s*(?:'[^']*',\s*)?'Close'\s*\)\s*\}\s*</g,
];

function visibleCloses(text: string): number {
  return CLOSE_PATTERNS.reduce((count, pattern) => count + (text.match(pattern)?.length ?? 0), 0);
}

// A header option that takes the way back away: `backButton` with anything but `true` (as a property `backButton: x`,
// the shorthand `{ backButton }` or a JSX attribute `backButton={x}`), or `noHeader` in any of these forms.
function headerWithoutWayBack(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/\bbackButton(?::\s*([^,\n}]+)|=\{([^}\n]*)\}|\s*(?=[,}]))/g)) {
    const value = (match[1] ?? match[2] ?? '').trim();
    if (value !== 'true') found.push(`backButton: ${value || '(shorthand)'}`);
  }
  for (const match of text.matchAll(/\bnoHeader(?::\s*([^,\n}]+)|=\{([^}\n]*)\}|\s*(?=[,}]))/g)) {
    found.push(`noHeader: ${(match[1] ?? match[2] ?? '').trim() || '(shorthand)'}`);
  }
  return found;
}

// `set…Params(new URLSearchParams())` without `{ replace: true }`: it pushes a new history entry of the same page.
function clearsParamsByPush(text: string): boolean {
  return /\bset(?:Url|Search)Params\(\s*new URLSearchParams\(\)\s*\)/.test(text);
}

describe('navigation rule', () => {
  it('reads src/ (the scan itself works)', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(visibleCloses(source('screens/buy-info.screen.tsx'))).toBeGreaterThan(0);
  });

  it('finds a visible Close and leaves the accessible name of an icon alone', () => {
    expect(visibleCloses("<Button label={translate('general/actions', 'Close')} />")).toBe(1);
    expect(visibleCloses("<Flow cancelLabel={translate('screens/home', 'Close')} />")).toBe(1);
    expect(visibleCloses("<button onClick={close}>\n  {t('Close')}\n</button>")).toBe(1);
    expect(visibleCloses("<button aria-label={translate('general/actions', 'Close')} />")).toBe(0);
    expect(visibleCloses("<button title={translate('screens/compliance', 'Close')} />")).toBe(0);
    expect(visibleCloses("<button>{t('Close menu')}</button>")).toBe(0);
  });

  it('has no button at the bottom that only closes', () => {
    const offending = files
      .filter(({ path, text }) => !CLOSE_EXCEPTIONS[path] && visibleCloses(text) > 0)
      .map(({ path }) => path);
    // The way back is the control at the top left (CONTRIBUTING.md, "Navigation: the way back").
    expect(offending).toEqual([]);
  });

  it('lists no Close exception that has no Close any more', () => {
    const stale = Object.keys(CLOSE_EXCEPTIONS).filter((path) => visibleCloses(source(path)) === 0);
    expect(stale).toEqual([]);
  });

  it('finds a header without its way back', () => {
    expect(headerWithoutWayBack('useLayoutOptions({ title, backButton: false });')).toEqual(['backButton: false']);
    expect(headerWithoutWayBack('useLayoutOptions({ backButton: !done, noHeader: open })')).toEqual([
      'backButton: !done',
      'noHeader: open',
    ]);
    expect(headerWithoutWayBack('useLayoutOptions({ title, backButton: true, onBack });')).toEqual([]);
    // shorthand and JSX forms
    expect(headerWithoutWayBack('useLayoutOptions({ title, backButton });')).toEqual(['backButton: (shorthand)']);
    expect(headerWithoutWayBack('useLayoutOptions({ noHeader, title })')).toEqual(['noHeader: (shorthand)']);
    expect(headerWithoutWayBack('<Navigation backButton={false} />')).toEqual(['backButton: false']);
    expect(headerWithoutWayBack('<Navigation backButton={true} noHeader={open} />')).toEqual(['noHeader: open']);
    // a type or a default is no option that switches it off
    expect(headerWithoutWayBack('interface X { backButton?: boolean; noHeader?: boolean }')).toEqual([]);
  });

  it('switches the way back of the header off only on the listed screens', () => {
    const offending = files
      .filter(({ path }) => path.startsWith('screens/') || path.startsWith('components/'))
      .filter(({ path }) => path !== 'components/navigation.tsx' && path !== 'components/layout.tsx')
      .flatMap(({ path, text }) =>
        HEADER_EXCEPTIONS[path] ? [] : headerWithoutWayBack(text).map((o) => `${path}: ${o}`),
      );
    expect(offending).toEqual([]);
  });

  it('lists no header exception that keeps its way back', () => {
    const stale = Object.keys(HEADER_EXCEPTIONS).filter((path) => headerWithoutWayBack(source(path)).length === 0);
    expect(stale).toEqual([]);
  });

  // A screen that clears its URL parameters when it opens must replace its history entry: a pushed second entry of the
  // same page made the way back lead to the page itself (/invoice on DEV, found by the DEV proof of the rule).
  it('finds a page that pushes a copy of itself when it clears its URL parameters', () => {
    expect(clearsParamsByPush('setUrlParams(new URLSearchParams());')).toBe(true);
    expect(clearsParamsByPush('setSearchParams(new URLSearchParams())')).toBe(true);
    expect(clearsParamsByPush('setUrlParams(new URLSearchParams(), { replace: true });')).toBe(false);
  });

  it('lets no screen push a copy of itself when it clears its URL parameters', () => {
    const offending = files
      .filter(({ path }) => path.startsWith('screens/'))
      .filter(({ text }) => clearsParamsByPush(text))
      .map(({ path }) => path);
    expect(offending).toEqual([]);
  });

  it('puts the way back first in the shared controls: header, Modal, passkey sheet and sign-in frame', () => {
    // app header: the back button before the title and the menu
    const navigation = source('components/navigation.tsx');
    expect(navigation.indexOf('<BackButton')).toBeGreaterThan(-1);
    expect(navigation.indexOf('<BackButton')).toBeLessThan(navigation.indexOf('<MenuIcon'));
    expect(navigation).toMatch(/className="absolute left-4/);
    // Modal: the close control before the title in its header row
    const modal = source('components/modal.tsx');
    expect(modal.indexOf('data-testid="modal-close"')).toBeGreaterThan(-1);
    expect(modal.indexOf('data-testid="modal-close"')).toBeLessThan(modal.indexOf('{title}</div>'));
    // passkey sheet: the X before the title
    const sheet = source('components/home/wallet/passkey-sheet.tsx');
    expect(sheet.indexOf("'Close')}")).toBeGreaterThan(-1);
    // the title carries an id of its own per sheet (useId), so a sheet over another keeps its own name
    expect(sheet.indexOf('id={titleId}')).toBeGreaterThan(-1);
    expect(sheet.indexOf("'Close')}")).toBeLessThan(sheet.indexOf('id={titleId}'));
    // passkey sign-in frame: the step's way back before its content
    const frame = source('components/home/wallet/passkey-login-frame.tsx');
    expect(frame.indexOf('data-testid="passkey-flow-back"')).toBeGreaterThan(-1);
    expect(frame.indexOf('data-testid="passkey-flow-back"')).toBeLessThan(frame.indexOf('{children}</div>'));
    expect(frame.indexOf('<PasskeyFlowBack back={back}')).toBeGreaterThan(-1);
    expect(frame.indexOf('<PasskeyFlowBack back={back}')).toBeLessThan(frame.indexOf('{children}</div>'));
    // the sign-in card (AuthSurface): a step's way back first in the card's header, before the title (#2433)
    const home = source('screens/home.screen.tsx');
    const header = home.slice(home.indexOf('<header className="dfx-wallet-auth-header"'));
    expect(header.indexOf('<PasskeyFlowBack back={shownBack}')).toBeGreaterThan(-1);
    expect(header.indexOf('<PasskeyFlowBack back={shownBack}')).toBeLessThan(
      header.indexOf('<h1 id="dfx-wallet-auth-title"'),
    );
    expect(home.indexOf('<PasskeyFlowBackSlot.Provider value={bare ? undefined : setBack}>')).toBeGreaterThan(-1);
  });
});
