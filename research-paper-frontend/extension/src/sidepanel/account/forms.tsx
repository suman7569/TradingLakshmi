// Small accessible form building blocks (FRONTEND_DESIGN 7, WCAG 2.2 AA target): every input has a
// visible label, errors are linked with aria-describedby and announced, busy forms disable submit.
import { type AppError, FIELD_ERROR_MESSAGES, fieldErrors } from '@ocl/shared';
import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import type {
  FieldError,
  FieldValues,
  Path,
  UseFormRegisterReturn,
  UseFormSetError,
} from 'react-hook-form';

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  registration: UseFormRegisterReturn;
  error?: FieldError | undefined;
  hint?: string;
}

export function Field({
  label,
  registration,
  error,
  hint,
  type = 'text',
  ...rest
}: FieldProps): React.JSX.Element {
  const id = useId();
  const [shown, setShown] = useState(false);
  const isPassword = type === 'password';
  const describedBy = [
    hint === undefined ? null : `${id}-hint`,
    error === undefined ? null : `${id}-error`,
  ]
    .filter((x) => x !== null)
    .join(' ');
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field-row">
        <input
          id={id}
          type={isPassword && shown ? 'text' : type}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy === '' ? undefined : describedBy}
          {...rest}
          {...registration}
        />
        {isPassword ? (
          <button
            type="button"
            className="link"
            aria-pressed={shown}
            aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            onClick={() => {
              setShown((v) => !v);
            }}
          >
            {shown ? 'Hide' : 'Show'}
          </button>
        ) : null}
      </div>
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      )}
      {error?.message === undefined ? null : (
        <p id={`${id}-error`} className="error" role="alert">
          {error.message}
        </p>
      )}
    </div>
  );
}

export function SubmitButton({
  busy,
  disabled = false,
  children,
}: {
  busy: boolean;
  /** Step 4.5: also disabled while e.g. an unlock wait runs. */
  disabled?: boolean;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <button type="submit" disabled={busy || disabled} aria-busy={busy}>
      {busy ? 'Please wait...' : children}
    </button>
  );
}

/** Form-level message (server error or success), announced by screen readers. */
export function Notice({
  kind,
  children,
}: {
  kind: 'error' | 'ok';
  children: ReactNode;
}): React.JSX.Element {
  return (
    <p
      className={kind === 'error' ? 'error notice' : 'ok notice'}
      role={kind === 'error' ? 'alert' : 'status'}
    >
      {children}
    </p>
  );
}

/**
 * Puts backend field errors (problem+json errors[]) onto the matching form fields. Returns true if
 * at least one field got an error (then no extra banner is needed).
 */
export function applyFieldErrors<T extends FieldValues>(
  error: AppError,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[],
): boolean {
  let applied = false;
  for (const [field, code] of Object.entries(fieldErrors(error))) {
    if ((fields as readonly string[]).includes(field)) {
      setError(field as Path<T>, {
        type: 'server',
        message: FIELD_ERROR_MESSAGES[code] ?? 'Please check this field.',
      });
      applied = true;
    }
  }
  return applied;
}

/** Wait hint for 429 answers. */
export function retryText(error: AppError): string {
  const s = error.safeDetails['retryAfterSeconds'];
  return typeof s === 'number' && s > 0 ? ` Try again in ${String(Math.ceil(s / 60))} min.` : '';
}
