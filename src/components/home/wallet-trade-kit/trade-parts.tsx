import { AssetIconSize, AssetIconVariant, DfxAssetIcon } from '@dfx.swiss/react-components';
import { useEffect, useId, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { FITTED_EVENT, visibleBottom, visibleTop } from './fit-screen';
import { ArrowDownIcon, CheckIcon, ChevronDownIcon, FiatFlag, FLAG_SYMBOLS, InfoIcon } from './trade-icons';

// The round symbol of a currency or an asset from the app's icon set (the variants are named by the symbol, as the
// asset selectors of the buy and sell pages use them); nothing for a symbol the set has no icon for.
export function UnitIcon({ symbol }: { symbol: string }): JSX.Element | null {
  // CHF and EUR as round flags, never the set's coin with letters in it.
  if (FLAG_SYMBOLS.includes(symbol)) {
    return (
      <span className="wtk-unit-icon" aria-hidden="true" data-icon={symbol}>
        <FiatFlag symbol={symbol} />
      </span>
    );
  }
  if (!(Object.values(AssetIconVariant) as string[]).includes(symbol)) return null;
  return (
    <span className="wtk-unit-icon" aria-hidden="true" data-icon={symbol}>
      <DfxAssetIcon asset={symbol as AssetIconVariant} size={AssetIconSize.MD} />
    </span>
  );
}

// One choice of a unit: its symbol, the name a screen reader reads and an optional second line in its menu.
export interface UnitOption {
  value: string;
  symbol: string;
  name: string;
  detail?: string;
}

interface TradeUnitProps {
  options: UnitOption[];
  value: string;
  onChange?: (value: string) => void;
  // Name of the menu ("Choose an asset"), already translated.
  menuLabel: string;
  // Name of the button that opens it, already translated ("Bitcoin, change").
  changeLabel: (option: UnitOption) => string;
}

// The unit right of an amount without a choice: the round symbol and the short name, as text.
export function FixedUnit({ symbol, name }: { symbol: string; name: string }): JSX.Element {
  return (
    <span className="wtk-unit" role="img" aria-label={name} data-testid="wallet-trade-unit">
      <UnitIcon symbol={symbol} />
      <span aria-hidden="true">{symbol}</span>
    </span>
  );
}

// The unit right of an amount. With several options it becomes a
// button with an arrow whose menu opens at the field, not as a sheet from below. The anchor is the card around it.
export function TradeUnit({ options, value, onChange, menuLabel, changeLabel }: TradeUnitProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const current = options.find((option) => option.value === value) ?? options[0];

  // Escape and a press outside the unit and its menu close the menu.
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event.type === 'keydown') {
        if ((event as KeyboardEvent).key !== 'Escape') return;
        (button.current as HTMLButtonElement).focus();
      } else if ((anchor.current as HTMLSpanElement).contains(event.target as Node)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', close);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', close);
    };
  }, [open]);

  if (options.length < 2 || !onChange) return <FixedUnit {...current} />;

  return (
    <span ref={anchor} className="contents">
      <button
        ref={button}
        type="button"
        className="wtk-unit wtk-unit-pick"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={changeLabel(current)}
        data-testid="wallet-trade-unit"
        onClick={() => setOpen((shown) => !shown)}
      >
        <UnitIcon symbol={current.symbol} />
        <span aria-hidden="true">{current.symbol}</span>
        <ChevronDownIcon />
      </button>
      {open ? (
        <UnitMenu
          id={menuId}
          label={menuLabel}
          options={options}
          value={current.value}
          onChoose={(next) => {
            setOpen(false);
            (button.current as HTMLButtonElement).focus();
            if (next !== current.value) onChange(next);
          }}
        />
      ) : null}
    </span>
  );
}

// The space between the field and its menu (the CSS's 6px), and the distance the menu keeps from the edge of the
// visible area.
const MENU_GAP = 6;
const MENU_EDGE = 8;

// Where the menu of a unit opens: below the field where it fits there whole; else on the side with more room, limited
// to that room, inside which it scrolls itself. `anchor` is the box the menu opens at, `bounds` the visible area (the
// visual viewport, and on top the content area of the screen).
export function menuPlacement(
  anchor: { top: number; bottom: number },
  menuHeight: number,
  bounds: { top: number; bottom: number },
): { up: boolean; maxHeight?: number } {
  const below = bounds.bottom - anchor.bottom - MENU_GAP - MENU_EDGE;
  const above = anchor.top - bounds.top - MENU_GAP - MENU_EDGE;
  if (menuHeight <= below) return { up: false };
  if (above > below) return { up: true, maxHeight: Math.max(0, above) };
  return { up: false, maxHeight: Math.max(0, below) };
}

// The open menu of a unit: below the field, above it where there is more room (menuPlacement).
function UnitMenu({
  id,
  label,
  options,
  value,
  onChoose,
}: {
  id: string;
  label: string;
  options: UnitOption[];
  value: string;
  onChoose: (value: string) => void;
}): JSX.Element {
  const menu = useRef<HTMLUListElement>(null);
  const [place, setPlace] = useState<{ up: boolean; maxHeight?: number }>({ up: false });

  // Measures the menu against the visible area (an open on-screen keyboard covers the bottom of the layout viewport, and
  // the title bar the top of the screen): the card the menu opens at and the list's full height (scrollHeight, also
  // while a limit cuts the list, inside which it scrolls). On opening, and again whenever that room changes (the window
  // turns or resizes, the on-screen keyboard opens or closes, the content area scrolls); the menu stays open. Moving the
  // focus to the chosen option on opening closes the keyboard of the amount field on a phone, which is such a change.
  // Only the opening moves the focus. The screen fits its density in the next frame after such a change, and after a
  // change of its content (an offer that comes, a notice), which moves the card: the menu also measures again after
  // every fit of its screen (FITTED_EVENT of fit-screen.tsx). The bottom is the visible bottom or the bottom of the box
  // that clips the menu, whichever is higher: the content area while the screen scrolls (data-scroll, overflow-y auto),
  // else the screen itself (overflow hidden). The listeners end with the menu.
  useLayoutEffect(() => {
    const element = menu.current as HTMLUListElement;
    const anchor = (element.closest('.wtk-anchor') ?? element.parentElement) as HTMLElement;
    const body = element.closest<HTMLElement>('.wtk-body');
    const screen = element.closest<HTMLElement>('.wtk-fit');
    const measure = () => {
      const top = Math.max(visibleTop(), body ? body.getBoundingClientRect().top : 0);
      const clip = screen?.dataset.scroll !== undefined ? body : screen;
      const bottom = Math.min(visibleBottom(), clip ? clip.getBoundingClientRect().bottom : Infinity);
      setPlace(menuPlacement(anchor.getBoundingClientRect(), element.scrollHeight, { top, bottom }));
    };
    measure();
    (element.querySelector('[aria-selected="true"]') as HTMLButtonElement).focus();
    const viewport = window.visualViewport;
    window.addEventListener('resize', measure);
    viewport?.addEventListener('resize', measure);
    viewport?.addEventListener('scroll', measure);
    body?.addEventListener('scroll', measure);
    screen?.addEventListener(FITTED_EVENT, measure);
    return () => {
      window.removeEventListener('resize', measure);
      viewport?.removeEventListener('resize', measure);
      viewport?.removeEventListener('scroll', measure);
      body?.removeEventListener('scroll', measure);
      screen?.removeEventListener(FITTED_EVENT, measure);
    };
  }, []);

  return (
    <ul
      ref={menu}
      id={id}
      role="listbox"
      aria-label={label}
      className="wtk-menu"
      data-up={place.up || undefined}
      style={place.maxHeight === undefined ? undefined : { maxHeight: `${place.maxHeight}px` }}
    >
      {options.map((option) => (
        <li key={option.value}>
          <button
            type="button"
            role="option"
            aria-selected={option.value === value}
            className="wtk-menu-option"
            onClick={() => onChoose(option.value)}
          >
            <UnitIcon symbol={option.symbol} />
            <span className="wtk-menu-name">
              {option.symbol} {option.detail ? <span className="wtk-menu-sub">{option.detail}</span> : null}
            </span>
            {option.value === value ? <CheckIcon /> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

interface SegmentOption {
  value: string;
  label: string;
  // Name for a screen reader when the label is an abbreviation.
  name?: string;
  symbol?: string;
}

// A choice of two or three options in the form of the fee choice on "Check the payment": a grey track, the chosen
// option navy with white type.
export function Segment({
  label,
  options,
  value,
  onChange,
  disabled = false,
  testId,
}: {
  label: string;
  options: SegmentOption[];
  value: string;
  onChange: (value: string) => void;
  // The choice is held: every option shows, none can be pressed.
  disabled?: boolean;
  testId?: string;
}): JSX.Element {
  return (
    <div className="wtk-seg" role="group" aria-label={label} data-testid={testId}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          aria-label={option.name}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.symbol ? <UnitIcon symbol={option.symbol} /> : null}
          {option.label}
        </button>
      ))}
    </div>
  );
}

// A card of an amount: its label on top, then the amount with its unit, then what belongs to it. `note` stands right of
// the label.
export function AmountCard({
  label,
  labelId,
  note,
  children,
  testId,
}: {
  label: string;
  labelId?: string;
  note?: ReactNode;
  children: ReactNode;
  testId?: string;
}): JSX.Element {
  const heading = (
    <h2 id={labelId} className="wtk-card-label">
      {label}
    </h2>
  );
  return (
    <section className="wtk-card wtk-anchor" aria-labelledby={labelId} data-testid={testId}>
      {note === undefined ? (
        heading
      ) : (
        <div className="wtk-card-head">
          {heading}
          {note}
        </div>
      )}
      {children}
    </section>
  );
}

// The `note` of a card: why its value cannot be taken, or what to do.
export function CardNote({ id, text }: { id: string; text?: string }): JSX.Element {
  return (
    <span id={id} role="alert" className="wtk-danger-line" data-testid={id}>
      {text}
    </span>
  );
}

// The place of a value the server has not answered yet: a quiet bar in the line of the value, which keeps its height.
export function Placeholder({ width }: { width: string }): JSX.Element {
  return <span className="wtk-placeholder" aria-hidden="true" style={{ width }} />;
}

// The arrow between the two amount cards.
export function CardArrow(): JSX.Element {
  return (
    <div className="wtk-arrow" aria-hidden="true">
      <ArrowDownIcon />
    </div>
  );
}

// A notice in the place of the exchange rate: information (tint) or a fault (red).
export function TradeNotice({
  tone = 'info',
  title,
  children,
  action,
  testId,
}: {
  tone?: 'info' | 'danger';
  title?: string;
  children?: ReactNode;
  action?: { label: string; onClick: () => void };
  testId?: string;
}): JSX.Element {
  return (
    <div
      className={`wtk-notice ${tone === 'danger' ? 'wtk-notice-danger' : 'wtk-notice-info'}`}
      role={tone === 'danger' ? 'alert' : undefined}
      data-testid={testId}
    >
      {tone === 'info' ? <InfoIcon /> : null}
      <div className="wtk-notice-text">
        {title ? <strong className="wtk-notice-title">{title}</strong> : null}
        {children}
        {action ? (
          <button type="button" className="wtk-notice-action" onClick={action.onClick}>
            {action.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}
