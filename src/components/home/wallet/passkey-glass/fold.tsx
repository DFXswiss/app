import type { JSX } from 'react';
import { useSettingsContext } from '../../../../contexts/settings.context';

// The last line of a folded card on the glass home page (assets, history): Show more, then Show less.
export function GlassFold({
  expanded,
  controls,
  onToggle,
}: {
  expanded: boolean;
  controls: string;
  onToggle: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <button type="button" data-glass="fold" aria-expanded={expanded} aria-controls={controls} onClick={onToggle}>
      {translate('screens/home', expanded ? 'Show less' : 'Show more')}
      <svg
        viewBox="0 0 24 24"
        className={expanded ? 'h-5 w-5 rotate-180' : 'h-5 w-5'}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        aria-hidden="true"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>
  );
}
