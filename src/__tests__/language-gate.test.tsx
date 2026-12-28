// LanguageGate holds the app until the catalog of the visitor's language is loaded (#1181), then stays open.

let mockReady = false;
const mockListeners = new Set<() => void>();

jest.mock('../translations', () => ({
  isLanguageReady: () => mockReady,
  onLanguageReady: (listener: () => void) => {
    mockListeners.add(listener);
    return () => mockListeners.delete(listener);
  },
}));

import { act, render, screen } from '@testing-library/react';
import { LanguageGate } from '../components/language-gate';

function setReady(ready: boolean): void {
  mockReady = ready;
  act(() => mockListeners.forEach((listener) => listener()));
}

describe('LanguageGate', () => {
  beforeEach(() => {
    mockReady = false;
    mockListeners.clear();
  });

  it('shows the children at once when the language is ready', () => {
    mockReady = true;

    render(<LanguageGate fallback={<p>loading</p>}>app</LanguageGate>);

    expect(screen.getByText('app')).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });

  it('shows the fallback until the catalog is loaded, then the children', () => {
    render(<LanguageGate fallback={<p>loading</p>}>app</LanguageGate>);

    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.queryByText('app')).not.toBeInTheDocument();

    setReady(true);

    expect(screen.getByText('app')).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });

  it('stays open once open, so nothing below unmounts', () => {
    render(<LanguageGate fallback={<p>loading</p>}>app</LanguageGate>);
    setReady(true);

    setReady(false);

    expect(screen.getByText('app')).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });

  it('unsubscribes when it unmounts', () => {
    const { unmount } = render(<LanguageGate fallback={<p>loading</p>}>app</LanguageGate>);
    expect(mockListeners.size).toBe(1);

    unmount();

    expect(mockListeners.size).toBe(0);
  });
});
