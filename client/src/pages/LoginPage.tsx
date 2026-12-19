import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthSplitShell } from '../components/AuthSplitShell';
import { FormAlert } from '../components/FormAlert';
import { PasswordField } from '../components/PasswordField';
import { loginRequest } from '../services/authService';
import { extractApiErrorMessage } from '../services/axiosClient';
import { dismissSessionExpired, setAuthSession } from '../store/authSlice';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { loginFormSchema, type LoginFormValues } from '../utilities/validators';

interface LocationState {
  from?: string;
}

export function LoginPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const sessionExpired = useAppSelector((state) => state.auth.sessionExpired);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginFormSchema),
    defaultValues: {
      email: '',
      password: '',
    },
  });

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    dispatch(dismissSessionExpired());

    try {
      const result = await loginRequest(values);
      dispatch(setAuthSession(result));

      const state = location.state as LocationState | null;
      if (result.workspaces.length === 0) {
        navigate('/onboarding', { replace: true });
        return;
      }

      const redirectTarget =
        state?.from && state.from.startsWith('/') && !state.from.startsWith('/login')
          ? state.from
          : '/dashboard';
      navigate(redirectTarget, { replace: true });
    } catch (error) {
      setServerError(extractApiErrorMessage(error, 'Unable to sign in. Please try again.'));
    }
  };

  return (
    <AuthSplitShell>
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-white">Welcome back</h2>
        <p className="mt-1.5 text-sm text-slate-400">Sign in to your workspace</p>
      </div>

      <div className="mt-6 space-y-3">
        {sessionExpired && !serverError && (
          <FormAlert tone="info" message="Your session has expired. Please sign in again." />
        )}
        {serverError && <FormAlert tone="error" message={serverError} />}
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4" noValidate>
        <div>
          <label htmlFor="login-email" className="mb-1.5 block text-sm font-medium text-slate-200">
            Email address
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            placeholder="name@company.com"
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? 'login-email-error' : undefined}
            className={`w-full rounded-xl border bg-[#0e1526] px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 transition focus:outline-none focus:ring-2 focus:ring-indigo-500/70 ${
              errors.email
                ? 'border-rose-500/80 focus:border-rose-500'
                : 'border-slate-700/90 hover:border-slate-600 focus:border-indigo-500'
            }`}
            {...register('email')}
          />
          {errors.email && (
            <p id="login-email-error" className="mt-1.5 text-xs text-rose-400" role="alert">
              {errors.email.message}
            </p>
          )}
        </div>

        <PasswordField
          id="login-password"
          label="Password"
          autoComplete="current-password"
          placeholder="Enter your password"
          error={errors.password?.message}
          {...register('password')}
        />

        <div className="flex justify-end">
          <Link
            to="/forgot-password"
            className="text-sm font-medium text-indigo-400 transition hover:text-indigo-300 focus:outline-none focus-visible:underline"
          >
            Forgot password?
          </Link>
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:bg-indigo-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b101d] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Signing in...</span>
            </>
          ) : (
            'Sign in'
          )}
        </button>
      </form>

      <div className="mt-6 border-t border-slate-800/80 pt-5 text-center text-sm text-slate-400">
        New to APIWatch Pro?{' '}
        <Link
          to="/register"
          className="font-medium text-indigo-400 transition hover:text-indigo-300 focus:outline-none focus-visible:underline"
        >
          Create an account
        </Link>
      </div>
    </AuthSplitShell>
  );
}
