import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { FormAlert } from '../components/FormAlert';
import { PasswordField } from '../components/PasswordField';
import { resetPasswordRequest } from '../services/authService';
import { extractApiErrorMessage } from '../services/axiosClient';
import { resetPasswordFormSchema, type ResetPasswordFormValues } from '../utilities/validators';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get('token') ?? '').trim();
  const [serverError, setServerError] = useState<string | null>(null);
  const [tokenInvalid, setTokenInvalid] = useState<boolean>(!token || token.length < 20);
  const [completed, setCompleted] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordFormSchema),
    defaultValues: { password: '', confirmPassword: '' },
  });

  const onSubmit = async (values: ResetPasswordFormValues) => {
    setServerError(null);

    try {
      await resetPasswordRequest({
        token,
        password: values.password,
        confirmPassword: values.confirmPassword,
      });
      setCompleted(true);
    } catch (error) {
      const message = extractApiErrorMessage(error, 'Unable to reset your password.');
      setServerError(message);
      if (/invalid|expired/i.test(message)) {
        setTokenInvalid(true);
      }
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#070b14] px-5 py-12 text-slate-100">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_center,_rgba(99,102,241,0.16),_transparent_48%)]"
      />

      <main className="relative w-full max-w-md rounded-2xl border border-slate-800/90 bg-[#0b101d]/95 p-7 shadow-2xl shadow-black/45 backdrop-blur sm:p-8">
        <div className="mb-6 flex justify-center">
          <BrandMark variant="solid" size="md" />
        </div>

        {completed ? (
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400 ring-1 ring-inset ring-emerald-500/30">
              <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">Password updated</h1>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-400">
              Your password has been reset and existing sessions have been signed out for security.
            </p>
            <Link
              to="/login"
              className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-400"
            >
              Sign in with new password
            </Link>
          </div>
        ) : tokenInvalid ? (
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/15 text-amber-400 ring-1 ring-inset ring-amber-500/30">
              <AlertTriangle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Invalid or expired link
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-400">
              {serverError ??
                'This password reset link is missing, invalid, or has already been used.'}
            </p>
            <Link
              to="/forgot-password"
              className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-400"
            >
              Request a new reset link
            </Link>
          </div>
        ) : (
          <>
            <div className="text-center">
              <h1 className="text-2xl font-bold tracking-tight text-white">Set a new password</h1>
              <p className="mt-2 text-sm text-slate-400">
                Choose a strong password of at least 12 characters.
              </p>
            </div>

            {serverError && (
              <div className="mt-5">
                <FormAlert tone="error" message={serverError} />
              </div>
            )}

            <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
              <PasswordField
                id="reset-password"
                label="New password"
                autoComplete="new-password"
                placeholder="Minimum 12 characters"
                error={errors.password?.message}
                {...register('password')}
              />

              <PasswordField
                id="reset-confirm-password"
                label="Confirm new password"
                autoComplete="new-password"
                placeholder="Re-enter your new password"
                error={errors.confirmPassword?.message}
                {...register('confirmPassword')}
              />

              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Resetting password...</span>
                  </>
                ) : (
                  'Reset password'
                )}
              </button>
            </form>
          </>
        )}
      </main>
    </div>
  );
}
