import { Eye, EyeOff } from 'lucide-react';
import { forwardRef, useState, type InputHTMLAttributes } from 'react';

interface PasswordFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  id: string;
  label: string;
  error?: string;
}

export const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(
  function PasswordField({ id, label, error, className = '', ...props }, ref) {
    const [visible, setVisible] = useState(false);

    return (
      <div>
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-200">
          {label}
        </label>
        <div className="relative">
          <input
            {...props}
            ref={ref}
            id={id}
            type={visible ? 'text' : 'password'}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${id}-error` : undefined}
            className={`w-full rounded-xl border bg-[#0e1526] px-4 py-2.5 pr-11 text-sm text-slate-100 placeholder-slate-500 transition focus:outline-none focus:ring-2 focus:ring-indigo-500/70 ${
              error
                ? 'border-rose-500/80 focus:border-rose-500'
                : 'border-slate-700/90 hover:border-slate-600 focus:border-indigo-500'
            } ${className}`}
          />
          <button
            type="button"
            onClick={() => setVisible((prev) => !prev)}
            aria-label={visible ? 'Hide password' : 'Show password'}
            className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 transition hover:text-slate-200 focus:outline-none focus-visible:text-indigo-400"
          >
            {visible ? <EyeOff className="h-4.5 w-4.5" /> : <Eye className="h-4.5 w-4.5" />}
          </button>
        </div>
        {error && (
          <p id={`${id}-error`} className="mt-1.5 text-xs text-rose-400" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  },
);
