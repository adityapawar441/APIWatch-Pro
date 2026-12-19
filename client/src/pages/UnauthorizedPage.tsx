import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';

export function UnauthorizedPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#070b14] px-6 text-center text-slate-100">
      <BrandMark variant="solid" size="md" />
      <div className="mt-6 flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/15 text-amber-400 ring-1 ring-inset ring-amber-500/30">
        <ShieldAlert className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="mt-4 text-2xl font-bold tracking-tight text-white">Access denied</h1>
      <p className="mt-2 max-w-md text-sm text-slate-400">
        You do not have permission to access this resource in the active workspace.
      </p>
      <div className="mt-6 flex items-center gap-3">
        <Link
          to="/dashboard"
          className="rounded-xl bg-indigo-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-400"
        >
          Go to dashboard
        </Link>
        <Link
          to="/login"
          className="rounded-xl border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
        >
          Sign in
        </Link>
      </div>
    </div>
  );
}
