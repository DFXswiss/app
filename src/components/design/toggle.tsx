import { useId, type ComponentPropsWithRef, type JSX, type ReactNode } from 'react';

// A row that turns one setting on or off at once; the whole row is its area.
export function SwitchRow({
  title,
  detail,
  checked,
  onChange,
  loading = false,
  disabled = false,
}: {
  title: ReactNode;
  // While it is disabled this line says why.
  detail?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  // The new value is on its way: the thumb stands there already, and the switch is locked.
  loading?: boolean;
  disabled?: boolean;
}): JSX.Element {
  const id = useId();
  return (
    <label className="ds-row ds-row-switch">
      <span className="ds-row-text">
        <span id={id} className="ds-row-title">
          {title}
        </span>
        {detail && (
          <span id={`${id}-detail`} className="ds-row-detail">
            {detail}
          </span>
        )}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="ds-switch"
        checked={checked}
        disabled={disabled}
        aria-busy={loading || undefined}
        aria-disabled={loading || undefined}
        aria-labelledby={id}
        aria-describedby={detail ? `${id}-detail` : undefined}
        onChange={(event) => !loading && onChange(event.target.checked)}
      />
    </label>
  );
}

// Confirms or selects something; it acts only with a button.
export function CheckBox({
  label,
  error,
  ...input
}: { label: ReactNode; error?: ReactNode } & Omit<ComponentPropsWithRef<'input'>, 'className'>): JSX.Element {
  const id = useId();
  return (
    <div>
      <label className="ds-check-area">
        <input
          {...input}
          type="checkbox"
          className="ds-check"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? id : undefined}
        />
        <span>{label}</span>
      </label>
      {error && (
        <p id={id} className="ds-field-text ds-field-error">
          {error}
        </p>
      )}
    </div>
  );
}
