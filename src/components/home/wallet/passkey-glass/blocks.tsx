import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type JSX,
  type ReactNode,
  type SVGProps,
} from 'react';
import { Link } from 'react-router-dom';

// The elements and the behaviour the wallet shares with the components of DESIGN.md, without a look: every class name
// comes from the caller. The wallet dresses them in page-parts.tsx, fold.tsx, reveal.tsx and copy-glyph.tsx, the app in
// src/components/design. They live in the wallet folder because wallet code imports only wallet files and a short list of
// modules (passkey-wallet-api-only.test.ts), which so reads them as well.

// The signs the blocks draw themselves, each a path on a 24 × 24 grid.
export const BLOCK_ICONS = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  down: 'M6 9l6 6 6-6',
  next: 'M9 6l6 6-6 6',
};

export type LineIconProps = Omit<SVGProps<SVGSVGElement>, 'path'> & { path: string };

export function LineIcon({ path, className, ...svg }: LineIconProps): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...svg}
    >
      <path d={path} />
    </svg>
  );
}

// What a press does: open a page of the app (`to`), open another site (`href`) or act (`onPress`).
export interface PressTarget {
  to?: string;
  href?: string;
  onPress?: () => void;
}

export const isPressable = ({ to, href, onPress }: PressTarget): boolean => Boolean(to ?? href ?? onPress);

// The real element of a press: a link where it opens an address, else a button.
export function Pressable({
  to,
  href,
  onPress,
  disabled,
  ...element
}: PressTarget & HTMLAttributes<HTMLElement> & { disabled?: boolean }): JSX.Element {
  if (to && !disabled) return <Link to={to} onClick={onPress} {...element} />;
  if (href && !disabled) {
    return <a href={href} target="_blank" rel="noopener noreferrer" onClick={onPress} {...element} />;
  }
  return <button type="button" disabled={disabled} onClick={onPress} {...element} />;
}

// The class names of a row's parts.
export interface RowLook {
  row: string;
  tile: string;
  icon: string;
  text: string;
  title: string;
  detail: string;
  end: string;
}

export interface RowProps extends PressTarget {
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
}

// One row of a card. With a target the whole row is one link or button. Its parts are inline, as a button holds them.
export function RowBlock({
  icon,
  title,
  detail,
  end,
  selected = false,
  disabled = false,
  children,
  look,
  ...target
}: RowProps & { look: RowLook }): JSX.Element {
  const content = (
    <>
      {icon && (
        <span className={look.tile}>
          <LineIcon path={icon} className={look.icon} />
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
      {!disabled && <LineIcon path={selected ? BLOCK_ICONS.check : BLOCK_ICONS.next} className={look.end} />}
    </Pressable>
  );
}

export interface RevealProps {
  id: string;
  open: boolean;
  late?: boolean;
  className?: string;
  children: ReactNode;
}

// What a row unfolds below itself. Closed, the content is `hidden`: out of sight, of the tab order and of screen
// readers. `late`: the content enters the page with the first opening; it stays there afterwards, because a panel that
// emptied at once could not fold away.
export function RevealBlock({
  id,
  open,
  late = false,
  className,
  look,
  children,
}: RevealProps & { look: string }): JSX.Element {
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

export interface UnfoldingProps {
  title: ReactNode;
  detail?: ReactNode;
  // Holds it open: a link leads here, or something inside waits for the user.
  open?: boolean;
  disabled?: boolean;
  children: ReactNode;
}

// A part of a card that opens below its own line. Its content stays out of the page until it is opened.
export function UnfoldingBlock({
  title,
  detail,
  open: held = false,
  disabled,
  children,
  look,
}: UnfoldingProps & { look: UnfoldingLook }): JSX.Element {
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
        {!disabled && <LineIcon path={BLOCK_ICONS.down} className={look.end} />}
      </button>
      <RevealBlock id={id} open={open} late look={look.reveal}>
        {children}
      </RevealBlock>
    </div>
  );
}

export interface FoldProps {
  expanded: boolean;
  controls: string;
  onToggle: () => void;
}

// The last line of a folded list: it shows the rest, then folds it again. Every other attribute goes to its button.
export function FoldBlock({
  expanded,
  controls,
  onToggle,
  ...button
}: FoldProps & ButtonHTMLAttributes<HTMLButtonElement>): JSX.Element {
  return <button type="button" {...button} aria-expanded={expanded} aria-controls={controls} onClick={onToggle} />;
}
