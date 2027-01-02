import { useEffect, useId, useState, type FocusEvent, type JSX, type KeyboardEvent } from 'react';
import { describedBy, FieldFrame, type FieldTexts } from './field';
import { Icon, ICONS } from './icon';
import { useDesignText } from './text';

export interface SelectOption {
  value: string;
  label: string;
  detail?: string;
}

type Choice =
  | { multiple?: false; value?: string; onChange: (value: string) => void }
  | { multiple: true; value: string[]; onChange: (value: string[]) => void };

type SelectProps = FieldTexts &
  Choice & {
    options: SelectOption[];
    placeholder?: string;
    disabled?: boolean;
    // A search field at the top, for a long list.
    search?: boolean;
    // What the list cannot offer yet, as "Add bank account", at its end.
    action?: { label: string; onPress: () => void };
  };

// The position a key moves to in a list; undefined: the key moves nothing.
export function movedTo(key: string, position: number, count: number): number | undefined {
  if (key === 'ArrowDown') return Math.min(position + 1, count - 1);
  if (key === 'ArrowUp') return Math.max(position - 1, 0);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return undefined;
}

// Whether the focus left an element with all its content: a press or a tab outside closes what it opened.
export const hasLeft = (event: FocusEvent<HTMLElement>): boolean => !event.currentTarget.contains(event.relatedTarget);

// Escape closes what is open, wherever in the control the focus is. A dialog around it stays open.
export const onEscape = (open: boolean, close: () => void) => (event: KeyboardEvent) => {
  if (!open || event.key !== 'Escape') return;
  event.stopPropagation();
  close();
};

export function Select(props: SelectProps): JSX.Element {
  const {
    label,
    hint,
    error,
    optional,
    loading,
    onCard,
    options,
    placeholder,
    disabled,
    search = false,
    action,
  } = props;
  const text = useDesignText();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [position, setPosition] = useState(0);
  const chosen = props.multiple ? props.value : options.map(({ value }) => value).filter((v) => v === props.value);
  const words = query.trim().toLowerCase();
  const found = options.filter((option) => `${option.label} ${option.detail ?? ''}`.toLowerCase().includes(words));
  const focusId = search ? `${id}-search` : `${id}-list`;

  useEffect(() => {
    if (open) (document.getElementById(focusId) as HTMLElement).focus();
  }, [open, focusId]);
  useEffect(() => {
    if (open) document.getElementById(`${id}-${position}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, id, position]);

  function unfold() {
    setQuery('');
    setPosition(
      Math.max(
        0,
        options.findIndex(({ value }) => chosen.includes(value)),
      ),
    );
    setOpen(true);
  }

  function close() {
    setOpen(false);
    (document.getElementById(id) as HTMLElement).focus();
  }

  function choose({ value }: SelectOption) {
    if (props.multiple) {
      props.onChange(chosen.includes(value) ? chosen.filter((other) => other !== value) : [...chosen, value]);
    } else {
      props.onChange(value);
      close();
    }
  }

  function keydown(event: KeyboardEvent) {
    const next = movedTo(event.key, position, found.length);
    if (event.key === 'Enter' || (event.key === ' ' && !search)) {
      event.preventDefault();
      if (found[position]) choose(found[position]);
    } else if (next !== undefined) {
      event.preventDefault();
      setPosition(Math.max(0, next));
    }
  }

  const list = {
    'aria-controls': `${id}-list`,
    'aria-activedescendant': found.length ? `${id}-${position}` : undefined,
    onKeyDown: keydown,
  };
  const shown = options.filter(({ value }) => chosen.includes(value)).map((option) => option.label);
  const field = { id, label, hint, error, optional, loading, onCard };
  return (
    <div onBlur={(event) => hasLeft(event) && setOpen(false)} onKeyDown={onEscape(open, close)}>
      <FieldFrame {...field}>
        <button
          type="button"
          id={id}
          role="combobox"
          className="ds-input ds-select-button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-labelledby={`${id}-label`}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, field)}
          onMouseDown={(event) => {
            // The focus stays in the open list, so this press closes it and does not open it again.
            if (open) event.preventDefault();
          }}
          onClick={() => (open ? close() : unfold())}
          onKeyDown={(event) => {
            if (!open && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
              event.preventDefault();
              unfold();
            }
          }}
        >
          <span className={shown.length ? 'ds-select-value' : 'ds-select-value ds-select-placeholder'}>
            {shown.length ? shown.join(', ') : (placeholder ?? text('Select'))}
          </span>
          {!loading && <Icon path={ICONS.down} className="ds-icon ds-turn" />}
        </button>
        {open && (
          <div className="ds-menu">
            {search && (
              <input
                // No `type="search"`: the browser would draw a clear cross of its own, small and in its own colours.
                type="text"
                inputMode="search"
                id={focusId}
                role="combobox"
                className="ds-input ds-menu-search"
                aria-label={text('Search')}
                aria-expanded="true"
                aria-autocomplete="list"
                placeholder={text('Search')}
                autoComplete="off"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPosition(0);
                }}
                {...list}
              />
            )}
            <ul
              id={`${id}-list`}
              role="listbox"
              className="ds-menu-list"
              tabIndex={search ? -1 : 0}
              aria-labelledby={`${id}-label`}
              aria-multiselectable={props.multiple}
              {...(search ? { onKeyDown: keydown } : list)}
            >
              {found.map((option, index) => (
                <li
                  key={option.value}
                  id={`${id}-${index}`}
                  role="option"
                  className="ds-option"
                  aria-selected={chosen.includes(option.value)}
                  data-active={index === position || undefined}
                  onClick={() => choose(option)}
                >
                  {props.multiple && <span className="ds-check" data-checked={chosen.includes(option.value)} />}
                  <span className="ds-row-text">
                    <span className="ds-row-title">{option.label}</span>
                    {option.detail && <span className="ds-row-detail">{option.detail}</span>}
                  </span>
                  {!props.multiple && chosen.includes(option.value) && <Icon path={ICONS.check} />}
                </li>
              ))}
            </ul>
            {!found.length && (
              <p role="status" className="ds-menu-empty">
                {text('No results')}
              </p>
            )}
            {action && (
              <button
                type="button"
                className="ds-option"
                // Safari gives a pressed button no focus: the list would lose it to nothing and close before the click.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setOpen(false);
                  action.onPress();
                }}
              >
                <Icon path={ICONS.add} />
                <span className="ds-row-text">{action.label}</span>
              </button>
            )}
          </div>
        )}
      </FieldFrame>
    </div>
  );
}
