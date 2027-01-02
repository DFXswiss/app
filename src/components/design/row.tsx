import type { JSX, ReactNode } from 'react';
import { CopyButton } from './copy-button';
import { Icon, ICONS } from './icon';
import { isPressable, Pressable, type PressTarget } from './pressable';

// The class names of a row's parts. The wallet passes its own (passkey-glass/page-parts.tsx), so one markup and one
// behaviour serve both looks.
export interface RowLook {
  row: string;
  tile: string;
  icon: string;
  text: string;
  title: string;
  detail: string;
  end: string;
}

const LOOK: RowLook = {
  row: 'ds-row',
  tile: 'ds-row-tile',
  icon: 'ds-icon',
  text: 'ds-row-text',
  title: 'ds-row-title',
  detail: 'ds-row-detail',
  end: 'ds-icon ds-row-end',
};

interface ListRowProps extends PressTarget {
  icon?: string;
  title: ReactNode;
  detail?: ReactNode;
  // At the right: a text, a state, or in a row without a press a control.
  end?: ReactNode;
  // The chosen entry of a list: a check at the right.
  selected?: boolean;
  // The second line then says why.
  disabled?: boolean;
  children?: ReactNode;
  look?: RowLook;
}

// One row of a card. With a target the whole row is one link or button. Its parts are inline, as a button holds them.
export function ListRow({
  icon,
  title,
  detail,
  end,
  selected = false,
  disabled = false,
  children,
  look = LOOK,
  ...target
}: ListRowProps): JSX.Element {
  const content = (
    <>
      {icon && (
        <span className={look.tile}>
          <Icon path={icon} className={look.icon} />
        </span>
      )}
      <span className={look.text}>
        <span className={look.title}>{title}</span>
        {detail && <span className={look.detail}>{detail}</span>}
        {children}
      </span>
      {end}
    </>
  );
  if (!isPressable(target)) return <div className={look.row}>{content}</div>;
  return (
    <Pressable {...target} className={look.row} disabled={disabled} aria-current={selected || undefined}>
      {content}
      {!disabled && <Icon path={selected ? ICONS.check : ICONS.next} className={look.end} />}
    </Pressable>
  );
}

// A name with its value. `copy` adds the button for a value that is used elsewhere: its name says what it copies, and
// `text` is what it copies where that differs from what is shown.
export function ValueRow({
  name,
  value,
  code = false,
  copy,
  highlighted = false,
}: {
  name: ReactNode;
  value: ReactNode;
  code?: boolean;
  copy?: { name: string; text: string };
  // The one value of a card the user must not miss.
  highlighted?: boolean;
}): JSX.Element {
  return (
    <div className={highlighted ? 'ds-row ds-row-value ds-row-highlighted' : 'ds-row ds-row-value'}>
      <span className="ds-row-name">{name}</span>
      <span className="ds-row-value-end">
        <span className={code ? 'ds-value ds-value-code' : 'ds-value'}>{value}</span>
        {copy && <CopyButton {...copy} />}
      </span>
    </div>
  );
}

// A transaction or another entry with a state and an amount.
export function EntryRow({
  details,
  state,
  tone = 'neutral',
  amount,
  ...row
}: Omit<ListRowProps, 'detail' | 'end' | 'children' | 'look'> & {
  details?: ReactNode;
  state: ReactNode;
  tone?: 'neutral' | 'warning' | 'danger' | 'success';
  amount: ReactNode;
}): JSX.Element {
  return (
    <ListRow {...row} detail={details} end={<span className="ds-row-amount">{amount}</span>}>
      <span className={`ds-row-state ds-tone-${tone}`}>{state}</span>
    </ListRow>
  );
}
