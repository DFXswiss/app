import type { JSX, ReactNode } from 'react';
import { Icon } from '../../../design/icon';
import { Pressable } from '../../../design/pressable';
import { ListRow, type RowLook } from '../../../design/row';
import { UnfoldingRow, type UnfoldingLook } from '../../../design/unfolding';
import { CopyGlyph } from './copy-glyph';

// The parts of the glass wallet's pages: rows with an icon tile, folds and values with a copy control. Their markup and
// their behaviour are those of src/components/design; here they get the class names of wallet-glass.css.

const ROW: RowLook = {
  row: 'passkey-row',
  tile: 'passkey-row-tile',
  icon: 'h-6 w-6',
  text: 'min-w-0 flex-1',
  title: 'block text-base font-medium [overflow-wrap:anywhere]',
  detail: 'block text-sm text-dfxGray-800',
  end: 'h-[18px] w-[18px] shrink-0',
};

const UNFOLDING: UnfoldingLook = {
  frame: 'passkey-disclosure',
  text: 'min-w-0 flex-1',
  title: 'block text-base font-semibold',
  detail: 'block text-sm text-dfxGray-800',
  end: 'passkey-turn h-5 w-5 shrink-0',
  reveal: 'passkey-reveal',
};

export function GlassIcon({ path, className = 'h-6 w-6' }: { path: string; className?: string }): JSX.Element {
  return <Icon path={path} className={className} />;
}

// One row of a white card: icon tile, title and a gray line. With onOpen the whole row is a button with a chevron; `end`
// is a control at the right of a row that only says something.
export function GlassRow({
  icon,
  title,
  sub,
  end,
  onOpen,
  children,
}: {
  icon: string;
  title: ReactNode;
  sub?: ReactNode;
  end?: ReactNode;
  onOpen?: () => void;
  children?: ReactNode;
}): JSX.Element {
  return (
    <ListRow icon={icon} title={title} detail={sub} end={onOpen ? undefined : end} onPress={onOpen} look={ROW}>
      {children}
    </ListRow>
  );
}

// A part of a card that opens below its own line. Its content stays out of the page until it is opened.
export function GlassDisclosure({
  title,
  sub,
  open,
  children,
}: {
  title: string;
  sub?: string;
  // Holds it open: something inside waits for the customer.
  open?: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <UnfoldingRow title={title} detail={sub} open={open} look={UNFOLDING}>
      {children}
    </UnfoldingRow>
  );
}

// The copy icon at the right of a value; it has no surface of its own.
export function CopyIconButton({
  name,
  onCopy,
  disabled = false,
}: {
  name: string;
  onCopy: () => void;
  disabled?: boolean;
}): JSX.Element {
  return (
    <Pressable className="passkey-icon-button" aria-label={name} disabled={disabled} onPress={onCopy}>
      <CopyGlyph />
    </Pressable>
  );
}
