import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, Loader2, MailCheck } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { FormAlert } from '../components/FormAlert';
import { forgotPasswordRequest } from '../services/authService';
import { extractApiErrorMessage } from '../services/axiosClient';
import { forgotPasswordFormSchema, type ForgotPasswordFormValues } from '../utilities/validators';

export function ForgotPasswordPage() {
  const [serverError, setServerError] = useState<string | null>(null);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordFormSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = async (values: ForgotPasswordFormValues) => {
    setServerError(null);
    setConfirmationMessage(null);

    try {
      const result = await forgotPasswordRequest(values);
      setConfirmationMessage(result.message);
    } catch (error) {
      setServerError(extractApiErrorMessage(error, 'Unable to process password reset request.'));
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

        {confirmationMessage ? (
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400 ring-1 ring-inset ring-emerald-500/30">
              <MailCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">Check your email</h1>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-400">{confirmationMessage}</p>
            <Link
              to="/login"
              className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              Return to sign in
            </Link>
          </div>
        ) : (
          <>
            <div className="text-center">
              <h1 className="text-2xl font-bold tracking-tight text-white">Reset your password</h1>
              <p className="mt-2 text-sm text-slate-400">
                Enter the email associated with your account and we&apos;ll send a single-use reset
                link.
              </p>
            </div>

            {serverError && (
              <div className="mt-5">
                <FormAlert tone="error" message={serverError} />
              </div>
            )}

            <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
              <div>
                <label
                  htmlFor="forgot-email"
                  className="mb-1.5 block text-sm font-medium text-slate-200"
                >
                  Email address
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  autoComplete="email"
                  placeholder="name@company.com"
                  aria-invalid={Boolean(errors.email)}
                  aria-describedby={errors.email ? 'forgot-email-error' : undefined}
                  className={`w-full rounded-xl border bg-[#0e1526] px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 transition focus:outline-none focus:ring-2 focus:ring-indigo-500/70 ${
                    errors.email
                      ? 'border-rose-500/80 focus:border-rose-500'
                      : 'border-slate-700/90 hover:border-slate-600 focus:border-indigo-500'
                  }`}
                  {...register('email')}
                />
                {errors.email && (
                  <p id="forgot-email-error" className="mt-1.5 text-xs text-rose-400" role="alert">
                    {errors.email.message}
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
                    <span>Sending reset link...</span>
                  </>
                ) : (
                  'Send reset link'
                )}
              </button>
            </form>

            <div className="mt-6 text-center">
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-400 transition hover:text-indigo-300"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back to sign in</span>
              </Link>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
