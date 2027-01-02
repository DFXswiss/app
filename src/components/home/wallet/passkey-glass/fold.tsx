import type { JSX } from 'react';
import { useSettingsContext } from '../../../../contexts/settings.context';
import { BLOCK_ICONS, FoldBlock, LineIcon, type FoldProps } from './blocks';

// The last line of a folded card on the glass home page (assets, history): Show all, then Show less. The shared line
// with the texts and the look of the wallet, whose arrow has sharp ends.
export function GlassFold(line: FoldProps): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <FoldBlock {...line} data-glass="fold">
      {translate('screens/home', line.expanded ? 'Show less' : 'Show all')}
      <LineIcon
        path={BLOCK_ICONS.down}
        className={line.expanded ? 'h-5 w-5 rotate-180' : 'h-5 w-5'}
        strokeLinecap={undefined}
        strokeLinejoin={undefined}
      />
    </FoldBlock>
  );
}
