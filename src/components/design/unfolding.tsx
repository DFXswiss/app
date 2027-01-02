import { useId, useState, type ButtonHTMLAttributes, type JSX, type ReactNode } from 'react';
import { Icon, ICONS } from './icon';
import { useDesignText } from './text';

// What a row unfolds below itself. Closed, the content is `hidden`: out of sight, of the tab order and of screen
// readers. `late`: the content enters the page with the first opening; it stays there afterwards, because a panel that
// emptied at once could not fold away.
export function Reveal({
  id,
  open,
  late = false,
  className,
  look = 'ds-reveal',
  children,
}: {
  id: string;
  open: boolean;
  late?: boolean;
  className?: string;
  look?: string;
  children: ReactNode;
}): JSX.Element {
  const [filled, setFilled] = useState(open || !late);
  if (open && !filled) setFilled(true);
  return (
    <div id={id} hidden={!open} className={look}>
      <div className={className}>{filled && children}</div>
    </div>
  );
}

// The class names of the parts, as in RowLook.
export interface UnfoldingLook {
  frame: string;
  row?: string;
  text: string;
  title: string;
  detail: string;
  end: string;
  reveal: string;
}

const LOOK: UnfoldingLook = {
  frame: 'ds-unfolding',
  row: 'ds-row',
  text: 'ds-row-text',
  title: 'ds-row-title',
  detail: 'ds-row-detail',
  end: 'ds-icon ds-row-end ds-turn',
  reveal: 'ds-reveal',
};

// A part of a card that opens below its own line. Its content stays out of the page until it is opened.
export function UnfoldingRow({
  title,
  detail,
  open: held = false,
  disabled,
  children,
  look = LOOK,
}: {
  title: ReactNode;
  detail?: ReactNode;
  // Holds it open: a link leads here, or something inside waits for the user.
  open?: boolean;
  disabled?: boolean;
  children: ReactNode;
  look?: UnfoldingLook;
}): JSX.Element {
  const id = useId();
  const [chosen, setChosen] = useState(false);
  const open = held || chosen;
  return (
    <div className={look.frame}>
      <button
        type="button"
        className={look.row}
        disabled={disabled}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setChosen(!open)}
      >
        <span className={look.text}>
          <span className={look.title}>{title}</span>
          {detail && <span className={look.detail}>{detail}</span>}
        </span>
        {!disabled && <Icon path={ICONS.down} className={look.end} />}
      </button>
      <Reveal id={id} open={open} late look={look.reveal}>
        {children}
      </Reveal>
    </div>
  );
}

// The last line of a folded list: it shows the rest, then folds it again. Every other attribute goes to its button.
export function FoldLine({
  expanded,
  controls,
  onToggle,
  children,
  icon,
  ...button
}: {
  expanded: boolean;
  controls: string;
  onToggle: () => void;
  children?: ReactNode;
  icon?: JSX.Element;
} & ButtonHTMLAttributes<HTMLButtonElement>): JSX.Element {
  const text = useDesignText();
  return (
    <button
      type="button"
      className="ds-fold-line"
      {...button}
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={onToggle}
    >
      {children ?? text(expanded ? 'Show less' : 'Show all')}
      {icon ?? <Icon path={ICONS.down} className="ds-icon ds-turn" />}
    </button>
  );
}
