import type { ReactNode } from 'react';
import { barPercent, convertValue, formatMoney, formatNumber } from './data';
import type { DashboardCopy } from './copy';
import type { BreakdownRow, Currency, Value } from './types';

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
  disabled?: (value: T) => boolean;
}

export function SegmentedControl<T extends string | number>({
  ariaLabel,
  value,
  options,
  onChange,
  className = '',
  testId,
  disabled,
}: SegmentedControlProps<T>): JSX.Element {
  return (
    <div className={`partner-segmented ${className}`} role="group" aria-label={ariaLabel} data-testid={testId}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'is-selected' : undefined}
          aria-pressed={option.value === value}
          data-testid={option.testId}
          disabled={disabled?.(option.value)}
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
  secondary?: boolean;
  wide?: boolean;
  unavailable?: string;
}

export function KpiTile({ testId, label, children, secondary = false, wide = false, unavailable }: KpiTileProps) {
  const classes = ['partner-kpi', secondary ? 'is-secondary' : '', wide ? 'is-wide' : ''].filter(Boolean).join(' ');
  return (
    <article className={classes} data-testid={testId} data-state={unavailable == null ? 'ready' : 'unavailable'}>
      <span className="partner-kpi-label">{label}</span>
      <strong className="partner-kpi-value" data-testid={unavailable == null ? 'kpi-value' : 'kpi-absent'}>
        {unavailable == null ? children : '–'}
      </strong>
      {unavailable == null ? null : (
        <span className="partner-kpi-caption" data-testid={`${testId}-caption`}>
          {unavailable}
        </span>
      )}
    </article>
  );
}

interface BreakdownPanelProps {
  testId: string;
  title: string;
  rows: BreakdownRow[];
  factor: number | null;
  currency: Currency;
  locale: string;
  copy: DashboardCopy;
}

export function BreakdownPanel({ testId, title, rows, factor, currency, locale, copy }: BreakdownPanelProps) {
  const converted = rows.map((row) => convertValue(row.volume, factor));
  return (
    <section
      className="partner-panel partner-breakdown"
      data-testid={testId}
      data-state={rows.length === 0 ? 'empty' : 'ready'}
    >
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <span className="partner-no-rows">{copy.noRows}</span>
      ) : (
        <div className="partner-breakdown-rows">
          <ul>
            {rows.map((row, index) => {
              const value = converted[index];
              return (
                <li
                  className="partner-breakdown-row"
                  key={`${row.key}-${index}`}
                  data-testid="bar-row"
                  data-state={value == null ? 'withheld' : 'ready'}
                >
                  <div className="partner-breakdown-line">
                    <span>{copy.rowLabels[row.key] ?? row.key}</span>
                    <span className="partner-breakdown-value">
                      <span>{formatMoney(value, currency, locale, copy.withheld, 0)}</span>
                      {row.transactions == null ? null : (
                        <span>({formatNumber(row.transactions, locale, copy.withheld)})</span>
                      )}
                    </span>
                  </div>
                  <div className="partner-bar" aria-hidden="true">
                    <div style={{ width: `${barPercent(value, converted)}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

interface ReferralCardProps {
  testId: string;
  label: string;
  value: Value;
  currency: Currency;
  locale: string;
  unavailable: string;
  caption?: string;
  captionTestId?: string;
}

export function ReferralCard({
  testId,
  label,
  value,
  currency,
  locale,
  unavailable,
  caption,
  captionTestId,
}: ReferralCardProps) {
  return (
    <article className="partner-referral-card" data-testid={testId} data-state={value == null ? 'withheld' : 'ready'}>
      <span className="partner-referral-label">{label}</span>
      <strong className="partner-referral-value" data-testid={value == null ? 'kpi-absent' : 'kpi-value'}>
        {value == null ? '–' : formatMoney(value, currency, locale, unavailable, 2)}
      </strong>
      {caption == null ? null : (
        <span className="partner-referral-caption" data-testid={captionTestId}>
          {caption}
        </span>
      )}
    </article>
  );
}
