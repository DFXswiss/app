import { startTransition, useOptimistic } from 'react';
import { FeatureFlags } from '../../../../config/feature-flags';

// Renders an update in the background, in pieces the browser can paint between: a render of the whole wallet at once
// would hold back the frames of the sliding selection. Without the glass design nothing slides, and the update renders
// as before.
export function renderBehind(update: () => void): void {
  if (FeatureFlags.walletGlassDesign) startTransition(update);
  else update();
}

// A choice whose value lives far above its buttons, such as the display currency of the whole wallet: the buttons show
// the new option at once, and the pages that depend on it render behind it (renderBehind).
export function useShownChoice<T>(value: T, onChange: (value: T) => void): [T, (value: T) => void] {
  const [shown, show] = useOptimistic(value);
  if (!FeatureFlags.walletGlassDesign) return [value, onChange];
  return [
    shown,
    (next) =>
      renderBehind(() => {
        show(next);
        onChange(next);
      }),
  ];
}
