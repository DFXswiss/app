import { useId, useState, type JSX, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from './button';
import { Icon, ICONS } from './icon';
import { MAX_SEGMENTS, thumb } from './segmented';
import { useDesignText } from './text';

// The filters above a table. Without `onSearch` they act at once and need no button. On a phone the bar folds into one
// row that says how many filters are set.
export function FilterBar({
  children,
  onSearch,
  onReset,
  loading = false,
  set = 0,
  results,
}: {
  children: ReactNode;
  onSearch?: () => void;
  onReset: () => void;
  loading?: boolean;
  set?: number;
  // The number of results, as a text: "1,234 results".
  results?: ReactNode;
}): JSX.Element {
  const text = useDesignText();
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <form
      role="search"
      className="ds-filters"
      onSubmit={(event) => {
        event.preventDefault();
        if (!loading) onSearch?.();
      }}
    >
      <button
        type="button"
        className="ds-row ds-filters-fold"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="ds-row-text">{set ? text('Filters ({{number}})', { number: set }) : text('Filters')}</span>
        <Icon path={ICONS.down} className="ds-icon ds-row-end ds-turn" />
      </button>
      <div id={id} className="ds-filters-fields" data-open={open}>
        {children}
        {onSearch && (
          <Button small type="submit" loading={loading}>
            {text('Search')}
          </Button>
        )}
        <Button kind="text" onClick={onReset}>
          {text('Reset filters')}
        </Button>
        {results && (
          <p role="status" className="ds-filters-results">
            {results}
          </p>
        )}
      </div>
    </form>
  );
}

// The parts of one subject, each with an address: up to four look like a segmented choice, more are a line of links.
export function TabLine({
  label,
  tabs,
}: {
  label: string;
  // `onClick` runs first and may take the place of opening the address (`preventDefault`).
  tabs: {
    to: string;
    label: ReactNode;
    current: boolean;
    onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  }[];
}): JSX.Element {
  const segmented = tabs.length <= MAX_SEGMENTS;
  const at = tabs.findIndex((tab) => tab.current);
  return (
    <nav
      aria-label={label}
      className={segmented ? 'ds-segmented' : 'ds-tabs'}
      style={segmented ? thumb(tabs.length, at) : undefined}
    >
      {tabs.map((tab, index) => (
        <Link
          key={tab.to}
          to={tab.to}
          className={segmented ? 'ds-segment' : 'ds-tab'}
          aria-current={index === at ? 'page' : undefined}
          onClick={tab.onClick}
        >
          <span>{tab.label}</span>
        </Link>
      ))}
    </nav>
  );
}

const count = (value: number) => value.toLocaleString('en-US');

// Below a table: which rows are shown, and the way to the others. Without a handler the button is off.
export function Pagination({
  from,
  to,
  total,
  onPrevious,
  onNext,
  loading,
}: {
  from: number;
  to: number;
  total: number;
  onPrevious?: () => void;
  onNext?: () => void;
  loading?: 'previous' | 'next';
}): JSX.Element {
  const text = useDesignText();
  return (
    <div className="ds-pagination">
      <p role="status">
        {text('{{from}}–{{to}} of {{total}}', { from: count(from), to: count(to), total: count(total) })}
      </p>
      <Button small kind="secondary" disabled={!onPrevious} loading={loading === 'previous'} onClick={onPrevious}>
        {text('Previous')}
      </Button>
      <Button small kind="secondary" disabled={!onNext} loading={loading === 'next'} onClick={onNext}>
        {text('Next')}
      </Button>
    </div>
  );
}
