import { useId, useState, type JSX, type ReactNode } from 'react';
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
  searchesOnEnter = true,
  searchLabel,
  resetLabel,
  loading = false,
  set = 0,
  results,
}: {
  children: ReactNode;
  onSearch?: () => void;
  onReset: () => void;
  // False where the Enter key in a field must not send the filters: only the button does then.
  searchesOnEnter?: boolean;
  // The names of the two buttons, where a page keeps its own.
  searchLabel?: ReactNode;
  resetLabel?: ReactNode;
  loading?: boolean;
  set?: number;
  // The number of results, as a text: "1,234 results". An empty text keeps the region that announces the next one.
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
        if (!loading && searchesOnEnter) onSearch?.();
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
          <Button
            small
            type={searchesOnEnter ? 'submit' : 'button'}
            loading={loading}
            onClick={searchesOnEnter ? undefined : onSearch}
          >
            {searchLabel ?? text('Search')}
          </Button>
        )}
        <Button kind="text" onClick={onReset}>
          {resetLabel ?? text('Reset filters')}
        </Button>
      </div>
      {results !== undefined && (
        <p role="status" className="ds-filters-results">
          {results}
        </p>
      )}
    </form>
  );
}

// The parts of one subject, each with an address: up to four look like a segmented choice, more are a line of links.
export function TabLine({
  label,
  tabs,
}: {
  label: string;
  tabs: { to: string; label: ReactNode; current: boolean }[];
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
