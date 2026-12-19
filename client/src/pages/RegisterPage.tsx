import { zodResolver } from '@hookform/resolvers/zod';
import { Check, Loader2, X } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { AuthSplitShell } from '../components/AuthSplitShell';
import { FormAlert } from '../components/FormAlert';
import { PasswordField } from '../components/PasswordField';
import { registerRequest } from '../services/authService';
import { extractApiErrorMessage } from '../services/axiosClient';
import { setAuthSession } from '../store/authSlice';
import { useAppDispatch } from '../store/hooks';
import { evaluatePasswordRequirements } from '../utilities/permissions';
import { registerFormSchema, type RegisterFormValues } from '../utilities/validators';

export function RegisterPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerFormSchema),
    defaultValues: {
      name: '',
      email: '',
      password: '',
      confirmPassword: '',
      acceptTerms: false,
    },
  });

  const passwordValue = watch('password');
  const passwordChecks = evaluatePasswordRequirements(passwordValue || '');

  const onSubmit = async (values: RegisterFormValues) => {
    setServerError(null);

    try {
      const result = await registerRequest(values);
      dispatch(setAuthSession(result));
      navigate('/onboarding', { replace: true });
    } catch (error) {
      setServerError(extractApiErrorMessage(error, 'Unable to create your account.'));
    }
  };

  return (
    <AuthSplitShell>
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-white">Create an account</h2>
        <p className="mt-1.5 text-sm text-slate-400">Start monitoring your APIs in minutes</p>
      </div>

      {serverError && (
        <div className="mt-5">
          <FormAlert tone="error" message={serverError} />
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4" noValidate>
        <div>
          <label
            htmlFor="register-name"
            className="mb-1.5 block text-sm font-medium text-slate-200"
          >
            Full name
          </label>
          <input
            id="register-name"
            type="text"
            autoComplete="name"
            placeholder="Alex Morgan"
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? 'register-name-error' : undefined}
            className={`w-full rounded-xl border bg-[#0e1526] px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 transition focus:outline-none focus:ring-2 focus:ring-indigo-500/70 ${
              errors.name
                ? 'border-rose-500/80 focus:border-rose-500'
                : 'border-slate-700/90 hover:border-slate-600 focus:border-indigo-500'
            }`}
            {...register('name')}
          />
          {errors.name && (
            <p id="register-name-error" className="mt-1.5 text-xs text-rose-400" role="alert">
              {errors.name.message}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="register-email"
            className="mb-1.5 block text-sm font-medium text-slate-200"
          >
            Email address
          </label>
          <input
            id="register-email"
            type="email"
            autoComplete="email"
            placeholder="name@company.com"
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? 'register-email-error' : undefined}
            className={`w-full rounded-xl border bg-[#0e1526] px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 transition focus:outline-none focus:ring-2 focus:ring-indigo-500/70 ${
              errors.email
                ? 'border-rose-500/80 focus:border-rose-500'
                : 'border-slate-700/90 hover:border-slate-600 focus:border-indigo-500'
            }`}
            {...register('email')}
          />
          {errors.email && (
            <p id="register-email-error" className="mt-1.5 text-xs text-rose-400" role="alert">
              {errors.email.message}
            </p>
          )}
        </div>

        <PasswordField
          id="register-password"
          label="Password"
          autoComplete="new-password"
          placeholder="Minimum 12 characters or a passphrase"
          error={errors.password?.message}
          {...register('password')}
        />

        <ul
          className="space-y-1.5 rounded-xl border border-slate-800/80 bg-[#080d18] px-3.5 py-2.5"
          aria-label="Password requirements"
        >
          {passwordChecks.map((item) => (
            <li
              key={item.label}
              className={`flex items-center gap-2 text-xs ${
                item.met ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              {item.met ? (
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <X className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
              )}
              <span>{item.label}</span>
            </li>
          ))}
        </ul>

        <PasswordField
          id="register-confirm-password"
          label="Confirm password"
          autoComplete="new-password"
          placeholder="Re-enter your password"
          error={errors.confirmPassword?.message}
          {...register('confirmPassword')}
        />

        <div>
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-300">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#0e1526] text-indigo-500 focus:ring-2 focus:ring-indigo-500/70"
              {...register('acceptTerms')}
            />
            <span>
              I acknowledge the APIWatch Pro terms of service and acceptable use guidelines.
            </span>
          </label>
          {errors.acceptTerms && (
            <p className="mt-1.5 text-xs text-rose-400" role="alert">
              {errors.acceptTerms.message}
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:bg-indigo-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b101d] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Creating account...</span>
            </>
          ) : (
            'Create account'
          )}
        </button>
      </form>

      <div className="mt-6 border-t border-slate-800/80 pt-5 text-center text-sm text-slate-400">
        Already have an account?{' '}
        <Link
          to="/login"
          className="font-medium text-indigo-400 transition hover:text-indigo-300 focus:outline-none focus-visible:underline"
        >
          Sign in
        </Link>
      </div>
    </AuthSplitShell>
  );
}
