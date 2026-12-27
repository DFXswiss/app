import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

// The guard patches Node.prototype for the whole Jest worker, so every test loads a fresh copy of the module and
// puts the browser's own methods back afterwards.
const nativeRemoveChild = Node.prototype.removeChild;
const nativeInsertBefore = Node.prototype.insertBefore;

async function loadGuard(): Promise<() => void> {
  jest.resetModules();
  return (await import('../util/translation-dom-guard')).installTranslationDomGuard;
}

// What Google Translate does to a text node it translates: it puts its own <font> element in the node's place, so
// the node React rendered is no longer in the document.
function translateText(container: HTMLElement, from: string, to: string): void {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && node.nodeValue !== from) node = walker.nextNode();
  if (!node?.parentNode) throw new Error(`text "${from}" not found`);
  const font = document.createElement('font');
  font.textContent = to;
  node.parentNode.replaceChild(font, node);
}

// A bare text next to a conditional element: the shape of most labels of the app.
function InsertCase({ show, footer }: { show: boolean; footer: string }) {
  return (
    <div>
      <p>
        {show && <b>new</b>}
        Amount
      </p>
      <footer>{footer}</footer>
    </div>
  );
}

function RemoveCase({ show, footer }: { show: boolean; footer: string }) {
  return (
    <div>
      <p>
        {show && 'Amount'}
        <i>icon</i>
      </p>
      <footer>{footer}</footer>
    </div>
  );
}

describe('installTranslationDomGuard', () => {
  let container: HTMLElement;
  let root: Root;
  let errors: unknown[];
  let warn: jest.SpyInstance;

  function render(element: JSX.Element): void {
    try {
      act(() => root.render(element));
    } catch (e) {
      errors.push(e);
    }
  }

  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    errors = [];
    root = createRoot(container, { onUncaughtError: (error) => errors.push(error) });
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    Node.prototype.removeChild = nativeRemoveChild;
    Node.prototype.insertBefore = nativeInsertBefore;
    warn.mockRestore();
  });

  describe('without the guard (the crash of the client error reports)', () => {
    // jsdom words the message differently from Chrome; the spy shows which DOM method threw.
    it('insertBefore throws NotFoundError and React unmounts the page', () => {
      render(<InsertCase show={false} footer="one" />);
      translateText(container, 'Amount', 'Betrag');
      const insertBefore = jest.spyOn(Node.prototype, 'insertBefore');

      render(<InsertCase show={true} footer="two" />);

      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ name: 'NotFoundError' });
      expect(insertBefore.mock.results).toContainEqual({ type: 'throw', value: errors[0] });
      expect(container.innerHTML).toBe('');
    });

    it('removeChild throws NotFoundError and React unmounts the page', () => {
      render(<RemoveCase show={true} footer="one" />);
      translateText(container, 'Amount', 'Betrag');
      const removeChild = jest.spyOn(Node.prototype, 'removeChild');

      render(<RemoveCase show={false} footer="two" />);

      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ name: 'NotFoundError' });
      expect(removeChild.mock.results).toContainEqual({ type: 'throw', value: errors[0] });
      expect(container.innerHTML).toBe('');
    });
  });

  describe('with the guard', () => {
    beforeEach(async () => (await loadGuard())());

    it('keeps rendering when React inserts before a translated text', () => {
      render(<InsertCase show={false} footer="one" />);
      translateText(container, 'Amount', 'Betrag');

      render(<InsertCase show={true} footer="two" />);

      expect(errors).toEqual([]);
      expect(container.querySelector('p')?.innerHTML).toBe('<font>Betrag</font>');
      expect(container.querySelector('footer')?.textContent).toBe('two');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('insertBefore');

      // Later updates keep working.
      render(<InsertCase show={true} footer="three" />);
      expect(errors).toEqual([]);
      expect(container.querySelector('footer')?.textContent).toBe('three');
    });

    it('keeps rendering when React removes a translated text', () => {
      render(<RemoveCase show={true} footer="one" />);
      translateText(container, 'Amount', 'Betrag');

      render(<RemoveCase show={false} footer="two" />);

      expect(errors).toEqual([]);
      expect(container.querySelector('p')?.innerHTML).toBe('<font>Betrag</font><i>icon</i>');
      expect(container.querySelector('footer')?.textContent).toBe('two');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('removeChild');
    });

    it('passes every call on a real child to the browser', () => {
      const parent = document.createElement('div');
      const first = document.createElement('span');
      const second = document.createElement('span');
      const last = document.createElement('span');

      expect(parent.insertBefore(second, null)).toBe(second);
      expect(parent.insertBefore(first, second)).toBe(first);
      expect(parent.appendChild(last)).toBe(last);
      expect(Array.from(parent.childNodes)).toEqual([first, second, last]);

      expect(parent.removeChild(second)).toBe(second);
      expect(Array.from(parent.childNodes)).toEqual([first, last]);
      expect(second.parentNode).toBeNull();
      expect(warn).not.toHaveBeenCalled();
    });

    it('ignores a stale node and keeps the parent unchanged', () => {
      const parent = document.createElement('div');
      const child = document.createElement('span');
      const stranger = document.createElement('span');
      const node = document.createElement('b');
      parent.appendChild(child);

      expect(parent.removeChild(stranger)).toBe(stranger);
      expect(parent.insertBefore(node, stranger)).toBe(node);

      expect(Array.from(parent.childNodes)).toEqual([child]);
      expect(node.parentNode).toBeNull();
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn.mock.calls[0].slice(1)).toEqual([stranger, parent]);
      expect(warn.mock.calls[1].slice(1)).toEqual([stranger, parent]);
    });
  });

  it('installs only once per page', async () => {
    const install = await loadGuard();
    install();
    const removeChild = Node.prototype.removeChild;
    const insertBefore = Node.prototype.insertBefore;
    expect(removeChild).not.toBe(nativeRemoveChild);
    expect(insertBefore).not.toBe(nativeInsertBefore);

    install();

    expect(Node.prototype.removeChild).toBe(removeChild);
    expect(Node.prototype.insertBefore).toBe(insertBefore);
  });
});
