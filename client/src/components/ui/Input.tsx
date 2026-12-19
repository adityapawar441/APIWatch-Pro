import { forwardRef, type InputHTMLAttributes } from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { id, label, error, hint, className = '', ...props },
  ref,
) {
  return (
    <div className="w-full">
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]">
          {label}
        </label>
      )}
      <input
        ref={ref}
        id={id}
        aria-invalid={Boolean(error)}
        className={`h-9 w-full rounded-lg border bg-[var(--bg-main)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors ${
          error
            ? 'border-rose-500'
            : 'border-[var(--border-default)] hover:border-[var(--text-muted)] focus:border-[var(--accent-primary)]'
        } ${className}`}
        {...props}
      />
      {error && (
        <p className="mt-1 text-xs text-rose-500" role="alert">
          {error}
        </p>
      )}
      {!error && hint && <p className="mt-1 text-xs text-[var(--text-secondary)]">{hint}</p>}
    </div>
  );
});
