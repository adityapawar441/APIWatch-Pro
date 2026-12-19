import { CheckCircle2, TrendingUp } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BrandMark } from './BrandMark';

interface AuthSplitShellProps {
  children: ReactNode;
}

const BENEFITS = [
  'Real-time API monitoring',
  'Intelligent incident detection',
  'Performance analytics',
] as const;

export function AuthSplitShell({ children }: AuthSplitShellProps) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#070b14] text-slate-100">
      {/* Subtle ambient background glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top_left,_rgba(99,102,241,0.14),_transparent_45%),radial-gradient(ellipse_at_bottom_right,_rgba(79,70,229,0.08),_transparent_50%)]"
      />

      <div className="relative mx-auto flex min-h-screen max-w-6xl flex-col justify-center px-5 py-8 sm:px-8 lg:grid lg:grid-cols-12 lg:items-center lg:gap-12">
        {/* Left brand & product value column */}
        <section className="mb-8 flex flex-col lg:col-span-6 lg:mb-0 lg:pr-4">
          <Link
            to="/login"
            className="mb-8 inline-flex w-fit items-center gap-3 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#070b14]"
          >
            <BrandMark variant="solid" size="sm" />
            <span className="text-xl font-semibold tracking-tight text-white">APIWatch Pro</span>
          </Link>

          <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Know when your APIs need you.
          </h1>
          <p className="mt-3 max-w-md text-base leading-relaxed text-slate-400">
            Monitor performance, detect incidents and keep your services running reliably.
          </p>

          {/* Illustrative API monitoring area chart */}
          <div className="mt-8 hidden max-w-md overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0b1120]/90 p-5 shadow-xl shadow-black/25 sm:block">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-300">Service availability</span>
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-400 ring-1 ring-inset ring-emerald-500/30">
                <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>

            <div className="mt-2 flex items-baseline gap-2.5">
              <span className="text-3xl font-bold tracking-tight text-white">99.98%</span>
              <span className="text-xs font-medium text-emerald-400">Sample uptime</span>
            </div>

            <div className="mt-4">
              <svg
                viewBox="0 0 360 110"
                className="h-28 w-full"
                role="img"
                aria-label="Illustrative API availability trend chart"
              >
                <defs>
                  <linearGradient id="apiwatchAreaGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#818cf8" stopOpacity="0.38" />
                    <stop offset="100%" stopColor="#6366f1" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                <line x1="0" y1="30" x2="360" y2="30" stroke="#1e293b" strokeWidth="1" />
                <line x1="0" y1="65" x2="360" y2="65" stroke="#1e293b" strokeWidth="1" />
                <line x1="0" y1="100" x2="360" y2="100" stroke="#1e293b" strokeWidth="1" />
                <path
                  d="M0 84 L40 68 L80 76 L120 46 L160 58 L200 32 L240 48 L280 26 L320 38 L360 16 L360 108 L0 108 Z"
                  fill="url(#apiwatchAreaGradient)"
                />
                <path
                  d="M0 84 L40 68 L80 76 L120 46 L160 58 L200 32 L240 48 L280 26 L320 38 L360 16"
                  fill="none"
                  stroke="#818cf8"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>

            <div className="mt-2 flex items-center justify-between border-t border-slate-800/80 pt-3">
              <span className="text-xs font-medium text-slate-400">Illustrative metrics</span>
              <span className="text-[11px] text-slate-500">Not live monitoring data</span>
            </div>
          </div>

          <ul className="mt-8 hidden space-y-3.5 sm:block">
            {BENEFITS.map((benefit) => (
              <li key={benefit} className="flex items-center gap-3 text-sm text-slate-300">
                <CheckCircle2 className="h-4.5 w-4.5 shrink-0 text-indigo-400" aria-hidden="true" />
                <span>{benefit}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Right form card column */}
        <section className="lg:col-span-6">
          <div className="mx-auto w-full max-w-md rounded-2xl border border-slate-800/90 bg-[#0b101d]/95 p-6 shadow-2xl shadow-black/40 backdrop-blur sm:p-8">
            {children}
          </div>
        </section>
      </div>
    </div>
  );
}
