import type { ButtonHTMLAttributes, JSX } from 'react';
import {
  FoldBlock,
  RevealBlock,
  UnfoldingBlock,
  type FoldProps,
  type RevealProps,
  type UnfoldingLook,
  type UnfoldingProps,
} from '../home/wallet/passkey-glass/blocks';
import { Icon, ICONS } from './icon';
import { useDesignText } from './text';

const LOOK: UnfoldingLook = {
  frame: 'ds-unfolding',
  row: 'ds-row',
  text: 'ds-row-text',
  title: 'ds-row-title',
  detail: 'ds-row-detail',
  end: 'ds-icon ds-row-end ds-turn',
  reveal: 'ds-reveal',
};

// What a row unfolds below itself.
export function Reveal(panel: RevealProps): JSX.Element {
  return <RevealBlock {...panel} look={LOOK.reveal} />;
}

// A part of a card that opens below its own line. Its content stays out of the page until it is opened.
export function UnfoldingRow(row: UnfoldingProps): JSX.Element {
  return <UnfoldingBlock {...row} look={LOOK} />;
}

// The last line of a folded list: it shows the rest, then folds it again. Every other attribute goes to its button.
export function FoldLine({
  children,
  ...line
}: FoldProps & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'>): JSX.Element {
  const text = useDesignText();
  return (
    <FoldBlock {...line} className="ds-fold-line">
      {children ?? text(line.expanded ? 'Show less' : 'Show all')}
      <Icon path={ICONS.down} className="ds-icon ds-turn" />
    </FoldBlock>
  );
}
