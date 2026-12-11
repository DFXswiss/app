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

  it('opens every Modal with a way back and an accessible name', () => {
    const withoutClose: string[] = [];
    const withoutName: string[] = [];
    for (const { path, text } of files) {
      for (const match of text.matchAll(/<Modal\b([\s\S]*?)>/g)) {
        const props = match[1];
        if (!/\bonClose=\{/.test(props) || /\bonClose=\{\s*undefined\s*\}/.test(props)) withoutClose.push(path);
        // A dialog needs its accessible name (Modal's type requires it too); a full-screen overlay may go without.
        const isDialog = /\bvariant=/.test(props);
        if (isDialog && (!/\blabel=/.test(props) || /\blabel=\{\s*undefined\s*\}/.test(props))) withoutName.push(path);
      }
    }
    expect(withoutClose).toEqual([]);
    expect(withoutName).toEqual([]);
  });
});
