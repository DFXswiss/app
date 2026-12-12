import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

// The overlay rule (CONTRIBUTING.md, "Overlays"): every overlay has an opaque surface, a visible close or back
// control, closes with Escape, and is checked on a mobile width and by a screenshot test. src/components/modal.tsx
// owns all of that, so an overlay goes through it. This test refuses a hand-made overlay anywhere else in src/
// unless it is listed below with the reason it cannot use Modal, and it checks that each listed one still keeps the
// rule on its own. The add-bank-account dialog of the wallet's sell page showed the sell form through itself and had
// no way back because the dialog variant left the surface and the close control to each caller.

const SRC = join(__dirname, '..');
const MODAL = 'components/modal.tsx';

// What makes a file an overlay: a layer fixed over the whole page, a portal, or a modal dialog role.
const OVERLAY_MARKERS: RegExp[] = [/\bfixed\s+inset-0\b/, /\bcreatePortal\s*\(/, /aria-modal/];

interface Exception {
  reason: string;
  // A click-catcher holds no content: it has no surface and needs no close control of its own.
  clickCatcher?: boolean;
}

const EXCEPTIONS: Record<string, Exception> = {
  'components/home/wallet/passkey-sheet.tsx': {
    reason:
      "The passkey wallet's bottom sheet: its own focus trap and sticky title row; white surface, Close, Escape and backdrop.",
  },
  'components/realunit/promo-qr-dialog.tsx': {
    reason:
      'Older than this rule and keeps it itself (white surface, Close, Escape, backdrop); moving it into Modal is a change of the RealUnit promo screen of its own.',
  },
  'screens/chat.screen.tsx': {
    reason: 'The image viewer: the image itself is the surface on a dark backdrop; Close, Escape and backdrop.',
  },
  'components/navigation.tsx': {
    reason: 'A transparent click-catcher that closes the open menu; it shows nothing.',
    clickCatcher: true,
  },
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = sourceFiles(SRC).map((path) => ({
  path: relative(SRC, path).split('\\').join('/'),
  text: readFileSync(path, 'utf8'),
}));

function isOverlay(text: string): boolean {
  return OVERLAY_MARKERS.some((marker) => marker.test(text));
}

describe('overlay contract', () => {
  it('finds the overlays of src/ (the scan itself works)', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(isOverlay(files.find((f) => f.path === MODAL)?.text ?? '')).toBe(true);
  });

  it('allows a hand-made overlay only where it is listed with its reason', () => {
    const unlisted = files
      .filter(({ path, text }) => path !== MODAL && isOverlay(text) && !EXCEPTIONS[path])
      .map(({ path }) => path);
    // An overlay goes through src/components/modal.tsx (CONTRIBUTING.md, "Overlays").
    expect(unlisted).toEqual([]);
  });

  it('lists no exception that is no overlay any more', () => {
    const stale = Object.keys(EXCEPTIONS).filter((path) => !isOverlay(files.find((f) => f.path === path)?.text ?? ''));
    expect(stale).toEqual([]);
  });

  it.each(Object.entries(EXCEPTIONS).filter(([, e]) => !e.clickCatcher))(
    'keeps the rule in the listed overlay %s',
    (path) => {
      const text = files.find((f) => f.path === path)?.text ?? '';
      expect(text).toMatch(/['"]Escape['"]/);
      expect(text).toMatch(/['"]Close['"]/);
      expect(text).toMatch(/role="dialog"/);
    },
  );

  it('reads opening tags whole: arrows, comparisons, strings and JSX inside props do not end them', () => {
    const source = [
      '<Modal isOpen={a > b} onClose={() => close()} variant="dialog" title={<h2>X</h2>}>',
      '<Modal onClose={() => close()} // the wallet names it\n variant={v} /* named */ label="" />',
      '<Modal onClose={f} variant="dialog" label={translate(\'s\', \'A > B\')}>',
      '<Modal isOpen onClose={undefined} className="a>b">',
      '<ModalButton onClick={f}>',
    ].join('\n');
    expect(modalTags(source).map((tag) => [...tag.keys()])).toEqual([
      ['isOpen', 'onClose', 'variant', 'title'],
      ['onClose', 'variant', 'label'],
      ['onClose', 'variant', 'label'],
      ['isOpen', 'onClose', 'className'],
    ]);
    expect(contractProblems(source)).toEqual([
      'dialog without a label (tag 0)',
      'dialog without a label (tag 1)',
      'no onClose (tag 3)',
    ]);
  });

  it('opens every Modal with a way back and every dialog with an accessible name', () => {
    const problems = files.flatMap(({ path, text }) => contractProblems(text).map((problem) => `${path}: ${problem}`));
    expect(problems).toEqual([]);
    // the scan sees the callers it guards, the wallet's bank-account dialog among them
    const selector = files.find((f) => f.path === 'components/order/bank-account-selector.tsx')?.text ?? '';
    expect(modalTags(selector)[0]?.get('label')).toBe('{dialogTitle}');
  });
});

// The attributes of every `<Modal …>` opening tag, by name with their raw value. Braces are balanced and quoted
// strings skipped, so a `>` inside `onClose={() => …}`, a comparison or a JSX `title={<h2>…</h2>}` does not end the
// tag early.
function modalTags(text: string): Map<string, string>[] {
  const tags: Map<string, string>[] = [];
  for (const match of text.matchAll(/<Modal(?![\w.])/g)) {
    const attributes = new Map<string, string>();
    let i = (match.index ?? 0) + match[0].length;
    while (i < text.length) {
      // blanks and comments between attributes
      for (;;) {
        if (/\s/.test(text[i])) i++;
        else if (text.startsWith('//', i)) i = text.indexOf('\n', i);
        else if (text.startsWith('/*', i)) i = text.indexOf('*/', i) + 2;
        else break;
      }
      if (text[i] === '>' || text.startsWith('/>', i)) break;
      const name = /^[A-Za-z][\w-]*/.exec(text.slice(i))?.[0];
      if (!name) break;
      i += name.length;
      if (text[i] !== '=') {
        attributes.set(name, '');
        continue;
      }
      const start = ++i;
      if (text[i] === '"' || text[i] === "'") {
        i = text.indexOf(text[i], i + 1) + 1;
      } else {
        let depth = 0;
        let quote: string | undefined;
        do {
          const c = text[i];
          if (quote) {
            if (c === '\\') i++;
            else if (c === quote) quote = undefined;
          } else if (c === '"' || c === "'" || c === '`') quote = c;
          else if (c === '{') depth++;
          else if (c === '}') depth--;
          i++;
        } while (depth > 0 && i < text.length);
      }
      attributes.set(name, text.slice(start, i));
    }
    tags.push(attributes);
  }
  return tags;
}

const EMPTY = /^(""|''|\{\s*(undefined|''|""|``)\s*\})$/;

// What a Modal call lacks: an onClose, and for a dialog (any call that sets a variant) a non-empty label.
function contractProblems(text: string): string[] {
  return modalTags(text).flatMap((tag, index) => {
    const problems: string[] = [];
    const onClose = tag.get('onClose');
    if (onClose === undefined || EMPTY.test(onClose)) problems.push(`no onClose (tag ${index})`);
    const label = tag.get('label');
    if (tag.has('variant') && (label === undefined || EMPTY.test(label))) {
      problems.push(`dialog without a label (tag ${index})`);
    }
    return problems;
  });
}
