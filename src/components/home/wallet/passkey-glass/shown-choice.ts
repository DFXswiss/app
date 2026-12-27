import { startTransition, useOptimistic } from 'react';

// A choice whose value lives far above its buttons, such as the display currency of the whole wallet: the buttons show
// the new option at once, and the pages that depend on it render in the background, in pieces the browser can paint
// between. One render of the whole wallet inside the press would hold back the frames of the sliding selection.
export function useShownChoice<T>(value: T, onChange: (value: T) => void): [T, (value: T) => void] {
  const [shown, show] = useOptimistic(value);
  return [
    shown,
    (next) =>
      startTransition(() => {
        show(next);
        onChange(next);
      }),
  ];
}
