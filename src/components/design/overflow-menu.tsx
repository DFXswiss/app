import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import { IconButton } from './button';
import { Icon, ICONS } from './icon';
import { Spinner } from './loading';
import { hasLeft, movedTo } from './select';
import { useDesignText } from './text';

export interface MenuAction {
  label: string;
  icon: string;
  onPress: () => void;
  // The destructive one: the last of the menu; it leads to its confirmation.
  danger?: boolean;
}

// The small actions of a row behind three dots. `label` says whose they are ("Actions for CH93 …").
export function OverflowMenu({
  label,
  actions,
  loading = false,
}: {
  label: string;
  actions: MenuAction[];
  // An action of it runs: the spinner stands in place of the button.
  loading?: boolean;
}): JSX.Element {
  const text = useDesignText();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = () => Array.from((menu.current as HTMLDivElement).querySelectorAll('button'));

  useEffect(() => {
    if (open) items()[0].focus();
  }, [open]);

  function close() {
    setOpen(false);
    (button.current as HTMLButtonElement).focus();
  }

  function keydown(event: KeyboardEvent) {
    const all = items();
    const next = movedTo(event.key, all.indexOf(event.target as HTMLButtonElement), all.length);
    if (event.key === 'Escape') {
      // A dialog around it stays open.
      event.stopPropagation();
      close();
    } else if (next !== undefined) {
      event.preventDefault();
      all[next].focus();
    }
  }

  if (loading) {
    return (
      <span role="status" className="ds-overflow-loading">
        <Spinner />
        <span className="ds-unseen">{text('Loading …')}</span>
      </span>
    );
  }
  return (
    <div className="ds-overflow" onBlur={(event) => hasLeft(event) && setOpen(false)}>
      <IconButton
        ref={button}
        label={label}
        icon={ICONS.more}
        aria-haspopup="menu"
        aria-expanded={open}
        onMouseDown={(event) => {
          // The focus stays in the open menu, so this press closes it and does not open it again.
          if (open) event.preventDefault();
        }}
        onClick={() => (open ? close() : setOpen(true))}
      />
      {open && (
        <div ref={menu} role="menu" aria-label={label} className="ds-menu ds-menu-right" onKeyDown={keydown}>
          {actions.map(({ label: name, icon, onPress, danger }) => (
            <button
              key={name}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={danger ? 'ds-option ds-option-danger' : 'ds-option'}
              // Safari gives a pressed button no focus, so the blur would close the menu before the click.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                close();
                onPress();
              }}
            >
              <Icon path={icon} />
              <span className="ds-row-text">{name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
