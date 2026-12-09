// Test of the run-time behaviour the bridge typings/react19-callback-ref.d.ts relies on: React 19 treats a callback
// ref that returns the stored element like React 18 did. It calls the ref with the element on mount and with null on
// unmount, and it does not take the returned element for a cleanup function. The callback is written exactly like the
// one in src/screens/payment-routes.screen.tsx.

import { render } from '@testing-library/react';
import { useRef } from 'react';

const recorded: Record<string, HTMLDivElement | null>[] = [];

function Links({ ids }: { ids: string[] }) {
  const refs = useRef<Record<string, HTMLDivElement | null>>({});
  recorded.push(refs.current);

  return (
    <>
      {ids.map((id) => (
        <div key={id} data-testid={id} ref={(el) => refs.current && (refs.current[id] = el)} />
      ))}
    </>
  );
}

describe('callback refs that return the stored element', () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    recorded.length = 0;
    consoleError = jest.spyOn(console, 'error');
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('stores the element on mount and null on unmount, without a warning', () => {
    const { getByTestId, rerender, unmount } = render(<Links ids={['a', 'b']} />);
    const refs = recorded[0];

    expect(refs.a).toBe(getByTestId('a'));
    expect(refs.b).toBe(getByTestId('b'));

    rerender(<Links ids={['a']} />);
    expect(refs.a).toBe(getByTestId('a'));
    expect(refs.b).toBeNull();

    unmount();
    expect(refs.a).toBeNull();
    expect(consoleError).not.toHaveBeenCalled();
  });
});
