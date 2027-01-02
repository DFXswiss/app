import type { JSX, MouseEvent, ReactNode, Ref } from 'react';
import { Link } from 'react-router-dom';
import { Icon, ICONS } from './icon';
import { LoadingLine } from './loading';
import { useDesignText } from './text';

export interface Column<Row> {
  key: string;
  // With the unit of a number.
  head: string;
  // No value, or an empty one, is shown as "–".
  cell: (row: Row) => ReactNode;
  // An amount, a number or an ID: aligned right.
  numeric?: boolean;
  // A name or a comment: up to two lines.
  wrap?: boolean;
  sortable?: boolean;
}

export interface Sort {
  key: string;
  descending: boolean;
}

interface DataTableProps<Row> {
  name: string;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  // The page a row opens: a link in its first cell, and a press elsewhere in the row does the same. A row without an
  // address opens nothing.
  linkOf?: (row: Row) => string | undefined;
  // At most two icon buttons at the right end.
  actions?: (row: Row) => ReactNode;
  selection?: { keys: string[]; nameOf: (row: Row) => string; onChange: (keys: string[]) => void };
  sort?: Sort;
  onSort?: (sort: Sort) => void;
  // Without rows it is the first load; with rows they stay.
  loading?: boolean;
  // What the line of the first load says, where a page keeps its own text.
  loadingText?: ReactNode;
  // A notice with "Try again", between head and rows.
  error?: ReactNode;
  empty: ReactNode;
  // The region that scrolls; a new page of the list moves the focus to it.
  ref?: Ref<HTMLDivElement>;
}

function openRow(event: MouseEvent<HTMLTableRowElement>): void {
  if ((event.target as Element).closest('a, button, input, label')) return;
  (event.currentTarget.querySelector('a.ds-table-link') as HTMLAnchorElement).click();
}

export function DataTable<Row>({
  name,
  columns,
  rows,
  rowKey,
  linkOf,
  actions,
  selection,
  sort,
  onSort,
  loading = false,
  loadingText,
  error,
  empty,
  ref,
}: DataTableProps<Row>): JSX.Element {
  const text = useDesignText();
  const width = columns.length + (selection ? 1 : 0) + (actions ? 1 : 0);
  const wide = (content: ReactNode) => (
    <tr>
      <td colSpan={width} className="ds-table-line">
        {content}
      </td>
    </tr>
  );

  function head({ key, head: label, numeric, sortable }: Column<Row>) {
    const order = sort?.key === key ? sort : undefined;
    const state = order?.descending ? 'descending' : 'ascending';
    return (
      <th
        key={key}
        scope="col"
        className={numeric ? 'ds-table-number' : undefined}
        aria-sort={sortable ? (order ? state : 'none') : undefined}
      >
        {sortable ? (
          <button
            type="button"
            className="ds-table-sort"
            onClick={() => onSort?.({ key, descending: order ? !order.descending : false })}
          >
            {label}
            {order && <Icon path={order.descending ? ICONS.sortDown : ICONS.sortUp} />}
          </button>
        ) : (
          label
        )}
      </th>
    );
  }

  function cell(row: Row, { key, cell: content, numeric, wrap }: Column<Row>, link?: string) {
    const value = content(row);
    const shown = value === undefined || value === null || value === '' ? '–' : value;
    return (
      <td key={key} className={numeric ? 'ds-table-number' : undefined}>
        {link ? (
          <Link to={link} className="ds-table-link">
            {shown}
          </Link>
        ) : wrap ? (
          <span className="ds-table-wrap">{shown}</span>
        ) : (
          shown
        )}
      </td>
    );
  }

  return (
    <div
      ref={ref}
      role="region"
      // Another name than the table's, or a screen reader says the same one twice.
      aria-label={text('{{name}}, scrollable area', { name })}
      tabIndex={0}
      className="ds-table-region"
    >
      <table className="ds-table" aria-label={name} aria-busy={loading || undefined}>
        <thead>
          <tr>
            {selection && (
              <th scope="col">
                <span className="ds-unseen">{text('Select')}</span>
              </th>
            )}
            {columns.map(head)}
            {actions && (
              <th scope="col">
                <span className="ds-unseen">{text('Actions')}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {error && wide(error)}
          {rows.map((row) => {
            const key = rowKey(row);
            const selected = selection?.keys.includes(key);
            const link = linkOf?.(row);
            return (
              <tr
                key={key}
                className={link ? 'ds-table-row ds-table-row-opens' : 'ds-table-row'}
                data-selected={selected || undefined}
                onClick={link ? openRow : undefined}
              >
                {selection && (
                  <td>
                    <label className="ds-table-select">
                      <input
                        type="checkbox"
                        className="ds-check"
                        aria-label={selection.nameOf(row)}
                        checked={selected}
                        onChange={() =>
                          selection.onChange(
                            selected ? selection.keys.filter((other) => other !== key) : [...selection.keys, key],
                          )
                        }
                      />
                    </label>
                  </td>
                )}
                {columns.map((column, index) => cell(row, column, index === 0 ? link : undefined))}
                {actions && <td className="ds-table-actions">{actions(row)}</td>}
              </tr>
            );
          })}
          {!rows.length && loading && wide(<LoadingLine>{loadingText}</LoadingLine>)}
          {!rows.length && !loading && !error && wide(empty)}
        </tbody>
      </table>
    </div>
  );
}
