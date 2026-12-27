import type { JSX, ReactNode } from 'react';
import { barPercent, formatMoney, formatNumber } from './data';
import type { DashboardCopy } from './copy';
import type { BreakdownRow, Currency } from './types';

export interface SegmentOption<T extends string | number> {
  value: T;
  label: string;
  testId?: string;
}

interface SegmentedControlProps<T extends string | number> {
  ariaLabel: string;
  value: T;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  testId?: string;
}

export function SegmentedControl<T extends string | number>({
  ariaLabel,
  value,
  options,
  onChange,
  className = '',
  testId,
}: SegmentedControlProps<T>): JSX.Element {
  return (
    <div className={`wallet-partner-segmented ${className}`} role="group" aria-label={ariaLabel} data-testid={testId}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'is-selected' : undefined}
          aria-pressed={option.value === value}
          data-testid={option.testId}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

interface KpiTileProps {
  testId: string;
  label: string;
  children: ReactNode;
  caption?: string;
}

export function KpiTile({ testId, label, children, caption }: KpiTileProps): JSX.Element {
  return (
    <article className="wallet-partner-kpi" data-testid={testId}>
      <span className="wallet-partner-kpi-label">{label}</span>
      <strong className="wallet-partner-kpi-value" data-testid="kpi-value">
        {children}
      </strong>
      {caption ? <span className="wallet-partner-kpi-caption">{caption}</span> : null}
    </article>
  );
}

interface BreakdownPanelProps {
  testId: string;
  title: string;
  rows: BreakdownRow[];
  currency: Currency;
  locale: string;
  copy: DashboardCopy;
  comparable?: boolean;
}

export function BreakdownPanel({
  testId,
  title,
  rows,
  currency,
  locale,
  copy,
  comparable = true,
}: BreakdownPanelProps): JSX.Element {
  const values = rows.map((row) => row.volume);
  return (
    <section
      className="wallet-partner-panel wallet-partner-breakdown"
      data-testid={testId}
      data-state={rows.length === 0 ? 'empty' : 'ready'}
    >
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <span className="wallet-partner-no-rows">{copy.noRows}</span>
      ) : (
        <div className="wallet-partner-breakdown-rows">
          <ul>
            {rows.map((row) => (
              <li className="wallet-partner-breakdown-row" key={row.key} data-testid="bar-row">
                <div className="wallet-partner-breakdown-line">
                  <span>{copy.rowLabels[row.key] ?? row.key}</span>
                  <span className="wallet-partner-breakdown-value">
                    <span>{formatMoney(row.volume, row.currency ?? currency, locale)}</span>
                    <span>({formatNumber(row.transactions, locale)})</span>
                  </span>
                </div>
                {comparable ? (
                  <div className="wallet-partner-bar" aria-hidden="true">
                    <div style={{ width: `${barPercent(row.volume, values)}%` }} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
