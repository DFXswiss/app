import { AssetIconSize, AssetIconVariant, DfxAssetIcon } from '@dfx.swiss/react-components';
import { useEffect, useId, useLayoutEffect, useRef, useState, type JSX, type ReactNode, type RefObject } from 'react';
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

// The unit right of an amount: the round symbol and the short name, as text. With several options it becomes a
// button with an arrow whose menu opens at the field, not as a sheet from below. The anchor is the card around it.
// While a menu is open, Escape (which gives the focus back to the button that opened it) and a press outside its anchor
// close it. A menu of the trade screens opens at its field (the unit, the payout account), never as a sheet.
export function useMenuDismiss(
  open: boolean,
  close: () => void,
  button: RefObject<HTMLElement | null>,
  anchor: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!open) return;
    const onEvent = (event: Event) => {
      if (event.type === 'keydown') {
        if ((event as KeyboardEvent).key !== 'Escape') return;
        (button.current as HTMLElement).focus();
      } else if ((anchor.current as HTMLElement).contains(event.target as Node)) {
        return;
      }
      close();
    };
    document.addEventListener('keydown', onEvent);
    document.addEventListener('pointerdown', onEvent);
    return () => {
      document.removeEventListener('keydown', onEvent);
      document.removeEventListener('pointerdown', onEvent);
    };
  }, [open]);
}

// An open menu turns upwards where the window has no room below it, and puts the focus on its chosen entry. When the
// window changes while it is open (a phone turned), it is placed again from its field, the `.wtk-anchor` the CSS places
// it at: below it where the window has room for it there (6px gap, 8px margin, as the CSS), else above it.
export function useMenuPlacement(menu: RefObject<HTMLElement | null>, chosen: string): boolean {
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    const element = menu.current as HTMLElement;
    if (element.getBoundingClientRect().bottom > window.innerHeight - 8) setUp(true);
    (element.querySelector(chosen) as HTMLElement | null)?.focus();
    const place = () => {
      const field = (
        (element.offsetParent as HTMLElement | null) ?? (element.parentElement as HTMLElement)
      ).getBoundingClientRect();
      setUp(field.bottom + 6 + element.offsetHeight > window.innerHeight - 8);
    };
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, []);
  return up;
}

export function TradeUnit({ options, value, onChange, menuLabel, changeLabel }: TradeUnitProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const current = options.find((option) => option.value === value) ?? options[0];

  // Escape and a press outside the unit and its menu close the menu.
  useMenuDismiss(open, () => setOpen(false), button, anchor);

  if (options.length < 2 || !onChange) {
    return (
      <span className="wtk-unit" role="img" aria-label={current.name} data-testid="wallet-trade-unit">
        <UnitIcon symbol={current.symbol} />
        <span aria-hidden="true">{current.symbol}</span>
      </span>
    );
  }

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

// The open menu of a unit: below the field, above it where the screen has no room below.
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
  const up = useMenuPlacement(menu, '[aria-selected="true"]');

  return (
    <ul ref={menu} id={id} role="listbox" aria-label={label} className="wtk-menu" data-up={up || undefined}>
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
  testId,
}: {
  label: string;
  options: SegmentOption[];
  value: string;
  onChange: (value: string) => void;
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
          onClick={() => onChange(option.value)}
        >
          {option.symbol ? <UnitIcon symbol={option.symbol} /> : null}
          {option.label}
        </button>
      ))}
    </div>
  );
}

// A card of an amount: its label on top, then the amount with its unit, then what belongs to it.
export function AmountCard({
  label,
  labelId,
  children,
  testId,
}: {
  label: string;
  labelId?: string;
  children: ReactNode;
  testId?: string;
}): JSX.Element {
  return (
    <section className="wtk-card wtk-anchor" aria-labelledby={labelId} data-testid={testId}>
      <h2 id={labelId} className="wtk-card-label">
        {label}
      </h2>
      {children}
    </section>
  );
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
