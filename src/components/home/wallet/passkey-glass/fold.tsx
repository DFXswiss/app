import type { JSX } from 'react';
import { useSettingsContext } from '../../../../contexts/settings.context';
import { Icon, ICONS } from '../../../design/icon';
import { FoldLine } from '../../../design/unfolding';

// The last line of a folded card on the glass home page (assets, history): Show all, then Show less. The shared line
// with the texts and the look of the wallet, whose arrow has sharp ends.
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
  const arrow = (
    <Icon
      path={ICONS.down}
      className={expanded ? 'h-5 w-5 rotate-180' : 'h-5 w-5'}
      strokeLinecap={undefined}
      strokeLinejoin={undefined}
    />
  );
  return (
    <FoldLine
      expanded={expanded}
      controls={controls}
      onToggle={onToggle}
      className={undefined}
      data-glass="fold"
      icon={arrow}
    >
      {translate('screens/home', expanded ? 'Show less' : 'Show all')}
    </FoldLine>
  );
}
