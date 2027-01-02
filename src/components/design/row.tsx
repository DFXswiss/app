import type { JSX, ReactNode } from 'react';
import { RowBlock, type RowLook, type RowProps } from '../home/wallet/passkey-glass/blocks';
import { CopyButton } from './copy-button';

const LOOK: RowLook = {
  row: 'ds-row',
  tile: 'ds-row-tile',
  icon: 'ds-icon',
  text: 'ds-row-text',
  title: 'ds-row-title',
  detail: 'ds-row-detail',
  end: 'ds-icon ds-row-end',
};

// One row of a card. With a target the whole row is one link or button.
export function ListRow(row: RowProps): JSX.Element {
  return <RowBlock {...row} look={LOOK} />;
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
}: Omit<RowProps, 'detail' | 'end' | 'children'> & {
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
