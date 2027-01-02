import { useId, type CSSProperties, type JSX, type KeyboardEvent, type ReactNode } from 'react';

interface Segment {
  value: string;
  label: ReactNode;
}

// The parts of a segmented choice are equally wide, so it has room for four.
export const MAX_SEGMENTS = 4;

interface SegmentedProps<T extends Segment> {
  label: string;
  options: T[];
  value: string;
  onChange: (value: string) => void;
}

// Where the thumb stands: the number of equal parts and the index of the chosen one (design.css).
export const thumb = (parts: number, at: number): CSSProperties =>
  ({ '--ds-segments': parts, '--ds-segment': at }) as CSSProperties;

// Two to four short options that apply at once. `labelled` shows the label above, as a field has it.
export function SegmentedChoice({
  label,
  options,
  value,
  onChange,
  disabled = false,
  labelled = false,
}: Omit<SegmentedProps<Segment>, 'value'> & {
  // None is chosen while there is no value.
  value?: string;
  disabled?: boolean;
  labelled?: boolean;
}): JSX.Element {
  const name = useId();
  const at = options.findIndex((option) => option.value === value);
  const choice = (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className="ds-segmented"
      style={thumb(options.length, at)}
    >
      {options.map((option) => (
        <label key={option.value} className="ds-segment">
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            disabled={disabled}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
  if (!labelled) return choice;
  return (
    <div>
      <span className="ds-field-label" aria-hidden="true">
        {label}
      </span>
      {choice}
    </div>
  );
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };

// The same look where it switches views: a tab list with the panel of the chosen tab below it.
export function SegmentedTabs({
  label,
  options,
  value,
  onChange,
}: SegmentedProps<Segment & { content: ReactNode }>): JSX.Element {
  const id = useId();
  const at = options.findIndex((option) => option.value === value);
  // Without a chosen tab the keyboard starts at the first one.
  const reachable = Math.max(at, 0);

  function keydown(event: KeyboardEvent) {
    const step = STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (reachable + step + options.length) % options.length;
    onChange(options[next].value);
    (document.getElementById(`${id}-${next}`) as HTMLElement).focus();
  }

  return (
    <>
      <div
        role="tablist"
        aria-label={label}
        className="ds-segmented"
        style={thumb(options.length, at)}
        onKeyDown={keydown}
      >
        {options.map((option, index) => (
          <button
            key={option.value}
            type="button"
            id={`${id}-${index}`}
            role="tab"
            className="ds-segment"
            tabIndex={index === reachable ? 0 : -1}
            aria-selected={index === at}
            aria-controls={`${id}-panel`}
            onClick={() => onChange(option.value)}
          >
            <span>{option.label}</span>
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={options[at] && `${id}-${at}`}>
        {options[at]?.content}
      </div>
    </>
  );
}
