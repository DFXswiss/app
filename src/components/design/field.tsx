import { useId, type ComponentPropsWithRef, type JSX, type ReactNode } from 'react';
import { Spinner } from './loading';
import { useDesignText } from './text';

// What every field has: a visible label, and below it a hint, or the error in its place.
export interface FieldTexts {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  loading?: boolean;
  // On a white card the field is filled with the ground.
  onCard?: boolean;
}

interface FieldFrameProps extends FieldTexts {
  id: string;
  // The value of an amount card: no fill, large, its error beside the label.
  amount?: boolean;
  children: ReactNode;
}

export const describedBy = (id: string, { hint, error }: FieldTexts): string | undefined =>
  (error ?? hint) ? `${id}-text` : undefined;

export function FieldFrame({
  id,
  label,
  hint,
  error,
  optional = false,
  loading = false,
  onCard = false,
  amount = false,
  children,
}: FieldFrameProps): JSX.Element {
  const text = useDesignText();
  const message = error ?? hint;
  return (
    <div className={`ds-field${onCard ? ' ds-field-on-card' : ''}${amount ? ' ds-field-amount' : ''}`}>
      <label htmlFor={id} id={`${id}-label`} className="ds-field-label">
        {label}
        {optional && ` ${text('(optional)')}`}
      </label>
      <div className="ds-field-box">
        {children}
        {loading && (
          <span role="status" className="ds-field-loading">
            <Spinner />
            <span className="ds-unseen">{text('Loading …')}</span>
          </span>
        )}
      </div>
      {message && (
        <p id={`${id}-text`} className={error ? 'ds-field-text ds-field-error' : 'ds-field-text'}>
          {message}
        </p>
      )}
    </div>
  );
}

type TextFieldProps = FieldTexts & { amount?: boolean } & Omit<ComponentPropsWithRef<'input'>, 'className'>;

export function TextField({
  label,
  hint,
  error,
  optional,
  loading,
  onCard,
  amount,
  id,
  ...input
}: TextFieldProps): JSX.Element {
  const ownId = useId();
  const field = { id: id ?? ownId, label, hint, error, optional, loading, onCard, amount };
  return (
    <FieldFrame {...field}>
      <input
        type="text"
        {...input}
        id={field.id}
        className="ds-input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(field.id, field)}
      />
    </FieldFrame>
  );
}

type TextAreaProps = FieldTexts & Omit<ComponentPropsWithRef<'textarea'>, 'className'>;

export function TextArea({ label, hint, error, optional, loading, onCard, id, ...area }: TextAreaProps): JSX.Element {
  const ownId = useId();
  const field = { id: id ?? ownId, label, hint, error, optional, loading, onCard };
  return (
    <FieldFrame {...field}>
      <textarea
        rows={3}
        {...area}
        id={field.id}
        className="ds-input ds-input-area"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(field.id, field)}
      />
    </FieldFrame>
  );
}
