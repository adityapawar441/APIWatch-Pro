import { Compass } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#070b14] px-6 text-center text-slate-100">
      <BrandMark variant="outline" size="lg" />
      <p className="mt-5 text-sm font-semibold uppercase tracking-widest text-indigo-400">404</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-white">Page not found</h1>
      <p className="mt-2 max-w-md text-sm text-slate-400">
        The page you are looking for does not exist or may have been moved.
      </p>
      <div className="mt-7 flex items-center gap-3">
        <Link
          to="/dashboard"
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-400"
        >
          <Compass className="h-4 w-4" aria-hidden="true" />
          <span>Back to app</span>
        </Link>
        <Link
          to="/status"
          className="rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
        >
          System status
        </Link>
      </div>
    </div>
  );
}
